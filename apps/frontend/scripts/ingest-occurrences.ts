/**
 * occurrence 取り込み CLI (S3 = mvp-definition A-4)
 *
 * article-index.json の `event_data` を Supabase (staging / production) へ upsert する。
 * GitHub Actions (`.github/workflows/ingest-occurrences.yml` が composite action
 * `.github/actions/sync-and-ingest` 経由で) から呼ばれるが、ローカルからも同じ形で実行できる。
 *
 * 使い方:
 *   INGEST_DATABASE_URL='postgresql://...pooler...' [INGEST_TARGET=staging|production] \
 *   pnpm ingest:occurrences [--dry-run] [--index <path>]
 *
 * - `INGEST_DATABASE_URL` は専用 env (DATABASE_URL へフォールバックしない、
 *   seed-masters.ts の SEED_DATABASE_URL と同じ事故防止)
 * - `INGEST_TARGET`: 取り込み先の表示名 (Job Summary の見出しに出す)。省略時は「対象の DB」
 * - `TEMPLATES_SOURCE_PATH`: revolution-templates のパス。あれば、DB に無い作品のうち辞書 (手書き + 自動生成)
 *   にある物を作ってから取り込む (dry-run では作らず、作る予定として計画に含める)。無ければ作らない
 * - 取り込みの後、記事の `event_data.title_media` を作品の媒体 (titles.media) に和集合で足す
 *   (媒体を固定した作品には足さない。dry-run では足す予定の数だけを表示する)
 * - `--dry-run`: DB からスナップショットを読み、実行計画とキューを表示するだけ
 *   (書き込みなし)
 * - 出力: 実行サマリを stdout へ。`GITHUB_STEP_SUMMARY` があれば Markdown 表を
 *   追記し、人手キューを `ingest-queue.json` (cwd) へ書く (Actions が artifact 化)。
 *   `GITHUB_OUTPUT` があれば人手キューの件数 (queue_actionable / queue_warnings /
 *   queue_breakdown) を書く (Slack 通知が読む。取り込みが失敗しても計画の時点で書く)
 * - exit code: 人手キューのみなら 0 (`::warning::` を出す)。入力の zod 違反や
 *   DB 接続失敗など、取り込み自体が成立しない場合は 1
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { drizzle } from 'drizzle-orm/postgres-js';
import { load as yamlLoad } from 'js-yaml';
import postgres from 'postgres';

import { EventDataSchema } from '@revolution/schemas/mdx-frontmatter';

import type { TitleRomajiYaml } from '../lib/ingest/build-master-seed';
import { applyTitleMedia, executePlan, executeTitleAdditions, fetchSnapshot } from '../lib/ingest/execute-ingest';
import {
  buildTitleDictionary,
  collectTitleMedia,
  planTitleAdditions,
  type TitleAdditionPlan,
} from '../lib/ingest/plan-title-additions';
import {
  planIngest,
  summarizeQueue,
  type ArticleEventData,
  type IngestPlan,
  type MasterSnapshot,
  type QueueSummary,
} from '../lib/ingest/plan-ingest';

const DRY_RUN = process.argv.includes('--dry-run');
const TARGET = process.env.INGEST_TARGET || '対象の DB';
const indexFlag = process.argv.indexOf('--index');
const INDEX_PATH =
  indexFlag >= 0 && process.argv[indexFlag + 1]
    ? process.argv[indexFlag + 1]
    : resolve(process.cwd(), 'lib/mdx/article-index.json');

/** 作品の辞書 (手書き + 自動生成)。TEMPLATES_SOURCE_PATH が無ければ null (作品を足さない) */
function loadTitleDictionary(): ReturnType<typeof buildTitleDictionary> | null {
  const templatesPath = process.env.TEMPLATES_SOURCE_PATH;
  if (!templatesPath) return null;
  const configDir = resolve(templatesPath, 'ai-writer/config');
  // 自動生成の辞書は無くてもよいファイル (templates の検証でも任意)。無い・空なら作品は無い扱い
  const load = (name: string): TitleRomajiYaml => {
    const path = resolve(configDir, name);
    if (!existsSync(path)) return { titles: {} };
    return (yamlLoad(readFileSync(path, 'utf8')) as TitleRomajiYaml | undefined) ?? { titles: {} };
  };
  return buildTitleDictionary(load('title-romaji-mapping.yaml'), load('title-romaji-mapping.generated.yaml'));
}

/**
 * dry-run で、辞書から作る予定の作品 (仮の id) と改名する作品、その別名を snapshot に足す
 * (計画とキューを、作った後の姿で見せる)
 */
function withPlannedTitles(snapshot: MasterSnapshot, additions: TitleAdditionPlan): MasterSnapshot {
  const titleIdBySlug = new Map(snapshot.titleIdBySlug);
  const titleIdByAlias = new Map(snapshot.titleIdByAlias);
  additions.titles.forEach((title, i) => titleIdBySlug.set(title.slug, -(i + 1)));
  for (const { from, to } of additions.renames) {
    const id = titleIdBySlug.get(from);
    if (id !== undefined) titleIdBySlug.set(to, id);
  }
  for (const { alias, titleSlug } of additions.titleAliases) {
    const id = titleIdBySlug.get(titleSlug);
    if (id !== undefined && !titleIdByAlias.has(alias)) titleIdByAlias.set(alias, id);
  }
  return { ...snapshot, titleIdBySlug, titleIdByAlias };
}

function fail(message: string): never {
  console.error(`\n❌ ${message}`);
  process.exit(1);
}

function loadArticles(): ArticleEventData[] {
  interface RawIndex {
    articles: Array<{ slug: string; event_data?: unknown }>;
  }
  const raw = JSON.parse(readFileSync(INDEX_PATH, 'utf8')) as RawIndex;

  const articles: ArticleEventData[] = [];
  const invalid: string[] = [];
  let withoutEventData = 0;

  for (const article of raw.articles) {
    if (article.event_data === undefined) {
      withoutEventData += 1;
      continue;
    }
    const parsed = EventDataSchema.safeParse(article.event_data);
    if (!parsed.success) {
      invalid.push(`${article.slug}: ${parsed.error.issues.map((i) => i.message).join(' / ')}`);
      continue;
    }
    articles.push({ articleSlug: article.slug, eventData: parsed.data });
  }

  if (withoutEventData > 0) {
    console.log(`ℹ️ event_data の無い記事 ${withoutEventData} 件をスキップしました`);
  }
  if (invalid.length > 0) {
    for (const line of invalid) console.error(`  - ${line}`);
    fail(
      `event_data が zod 契約 (EventDataSchema) に違反した記事 ${invalid.length} 件。上流 (AI Writer / index 生成) の不具合なので取り込みを中止します。`,
    );
  }
  return articles;
}

/** 人手キューの件数の表記。ログ・Job Summary・::warning:: で揃える */
function describeQueue(plan: IngestPlan, summary: QueueSummary): string {
  return `${plan.queue.length} 項目 (対応が要る対象 ${summary.actionable} / 非ブロッキング ${summary.warnings})`;
}

function printPlan(plan: IngestPlan, summary: QueueSummary): void {
  console.log('--- 取り込み計画 ---');
  console.log(`記事:            ${plan.stats.articles} 件 (うちスキップ ${plan.stats.articlesSkipped})`);
  console.log(`events:          ${plan.events.length} 件`);
  console.log(`event_titles:    ${plan.eventTitles.length} 件`);
  console.log(`event_categories:${plan.eventCategories.length} 件`);
  console.log(
    `occurrences:     ${plan.stats.occurrencesPlanned} 件 (insert ${plan.occurrences.filter((o) => o.action === 'insert').length} / update ${plan.occurrences.filter((o) => o.action === 'update').length})`,
  );
  console.log(`verified=true:   ${plan.occurrences.filter((o) => o.verified).length} 件`);
  console.log(`人手キュー:      ${describeQueue(plan, summary)}`);
  for (const item of plan.queue) {
    console.log(`  - [${item.reason}] ${item.detail} (記事 ${item.articleSlug})`);
  }
}

function writeGithubSummary(plan: IngestPlan, summary: QueueSummary, resultLine: string): void {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;

  const lines = [
    `## occurrence 取り込み結果 (${TARGET})`,
    '',
    resultLine,
    '',
    `| 項目 | 件数 |`,
    `|---|---|`,
    `| events | ${plan.events.length} |`,
    `| occurrences (計画) | ${plan.stats.occurrencesPlanned} |`,
    `| verified=true | ${plan.occurrences.filter((o) => o.verified).length} |`,
    `| 人手キュー | ${describeQueue(plan, summary)} |`,
    '',
  ];
  if (plan.queue.length > 0) {
    lines.push('### 人手キュー (承認 → venue-master.yaml / title-romaji-mapping.yaml へ追記 → seed → 再実行)');
    lines.push('', '| reason | 対象 | 記事 | event |', '|---|---|---|---|');
    for (const item of plan.queue) {
      lines.push(`| ${item.reason} | ${item.detail} | ${item.articleSlug} | ${item.eventSlug ?? '—'} |`);
    }
    lines.push('');
  }
  appendFileSync(summaryPath, lines.join('\n'));
}

function writeGithubOutput(summary: QueueSummary): void {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const breakdown = summary.actionableByReason.map(({ reason, count }) => `${reason} ${count}`).join(', ');
  appendFileSync(
    outputPath,
    `queue_actionable=${summary.actionable}\nqueue_warnings=${summary.warnings}\nqueue_breakdown=${breakdown}\n`,
  );
}

async function main(): Promise<void> {
  const articles = loadArticles();

  const dbUrl = process.env.INGEST_DATABASE_URL;
  if (!dbUrl) {
    fail(
      'INGEST_DATABASE_URL が未設定です。取り込み先の pooler URL を渡してください (DATABASE_URL へはフォールバックしません)。',
    );
  }
  const client = postgres(dbUrl, { prepare: false });
  const db = drizzle(client);

  try {
    let snapshot = await fetchSnapshot(db);

    // DB に無い作品のうち、辞書にある物を作る (人手のキューに残るのは辞書にも無い作品だけになる)
    const dictionary = loadTitleDictionary();
    const additions = planTitleAdditions(articles, snapshot, dictionary ?? new Map());
    if (!dictionary) console.log('辞書から作る作品: TEMPLATES_SOURCE_PATH が無いため作らない');
    else {
      console.log(`辞書から作る作品: ${additions.titles.length} 件${additions.titles.length > 0 ? ` (${additions.titles.map((t) => `${t.slug} ${t.name}`).join(', ')})` : ''}`);
      if (additions.renames.length > 0) {
        console.log(`辞書で slug が変わった作品の改名: ${additions.renames.map((r) => `${r.from} → ${r.to}`).join(', ')}`);
      }
      console.log(`辞書から足す作品の別名: ${additions.titleAliases.length} 件`);
    }
    if (DRY_RUN) {
      snapshot = withPlannedTitles(snapshot, additions);
    } else if (additions.titles.length > 0 || additions.renames.length > 0 || additions.titleAliases.length > 0) {
      const { created, renamed } = await executeTitleAdditions(db, additions);
      console.log(`辞書から作った作品: ${created} 件 / 改名した作品: ${renamed} 件`);
      snapshot = await fetchSnapshot(db);
    }

    const plan = planIngest(articles, snapshot);
    const summary = summarizeQueue(plan.queue);
    printPlan(plan, summary);
    writeGithubOutput(summary);

    if (plan.queue.length > 0) {
      writeFileSync('ingest-queue.json', `${JSON.stringify(plan.queue, null, 2)}\n`);
      console.log(`::warning::人手キュー ${describeQueue(plan, summary)} (ingest-queue.json / Job Summary を確認)`);
    }

    if (DRY_RUN) {
      console.log(`作品の媒体を足す候補: ${collectTitleMedia(articles, snapshot).size} 作品 (媒体を固定した作品と、もう持っている作品も含む。本実行ではそれらを書かない)`);
      writeGithubSummary(plan, summary, '**dry-run のため書き込みは行っていません。**');
      console.log('\n(--dry-run のため書き込みは行いません)');
      return;
    }

    const result = await executePlan(db, plan);
    const mediaUpdated = await applyTitleMedia(db, collectTitleMedia(articles, snapshot));
    console.log('--- 実行結果 ---');
    console.log(`作品の媒体を足した作品: ${mediaUpdated} 件`);
    console.log(
      `events upsert: ${result.eventsUpserted} / occurrences insert: ${result.occurrencesInserted} / update: ${result.occurrencesUpdated}`,
    );
    console.log(
      `event_titles: ${result.eventTitlesUpserted} / event_categories: ${result.eventCategoriesUpserted}`,
    );

    if (result.failures.length > 0) {
      for (const failure of result.failures) {
        console.error(`  - event "${failure.eventSlug}" の取り込みに失敗: ${failure.message}`);
      }
      writeGithubSummary(
        plan,
        summary,
        `⚠️ **event 単位の失敗 ${result.failures.length} 件** (他 event は取り込み済み)。ログを確認してください。`,
      );
      fail(`event 単位の失敗 ${result.failures.length} 件`);
    }

    writeGithubSummary(
      plan,
      summary,
      `✅ 取り込み完了: events ${result.eventsUpserted} / occurrences insert ${result.occurrencesInserted} + update ${result.occurrencesUpdated}`,
    );
    console.log('\n✅ 取り込み完了 (冪等 upsert)。');
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error));
});
