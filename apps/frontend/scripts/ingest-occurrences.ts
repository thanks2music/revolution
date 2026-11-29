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
 * - `--dry-run`: DB からスナップショットを読み、実行計画とキューを表示するだけ
 *   (書き込みなし)
 * - 出力: 実行サマリを stdout へ。`GITHUB_STEP_SUMMARY` があれば Markdown 表を
 *   追記し、人手キューを `ingest-queue.json` (cwd) へ書く (Actions が artifact 化)。
 *   `GITHUB_OUTPUT` があれば人手キューの件数 (queue_actionable / queue_warnings /
 *   queue_breakdown) を書く (Slack 通知が読む。取り込みが失敗しても計画の時点で書く)
 * - exit code: 人手キューのみなら 0 (`::warning::` を出す)。入力の zod 違反や
 *   DB 接続失敗など、取り込み自体が成立しない場合は 1
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { EventDataSchema } from '@revolution/schemas/mdx-frontmatter';

import { executePlan, fetchSnapshot } from '../lib/ingest/execute-ingest';
import {
  planIngest,
  summarizeQueue,
  type ArticleEventData,
  type IngestPlan,
  type QueueSummary,
} from '../lib/ingest/plan-ingest';

const DRY_RUN = process.argv.includes('--dry-run');
const TARGET = process.env.INGEST_TARGET || '対象の DB';
/** 取り込みの advisory lock の鍵。この DB でほかに advisory lock は使っていない */
const INGEST_ADVISORY_LOCK_KEY = 7_301_001;
const indexFlag = process.argv.indexOf('--index');
const INDEX_PATH =
  indexFlag >= 0 && process.argv[indexFlag + 1]
    ? process.argv[indexFlag + 1]
    : resolve(process.cwd(), 'lib/mdx/article-index.json');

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
  let lockConnection: postgres.ReservedSql | undefined;

  try {
    // 書き込む時は、同じ DB への取り込みを 1 つずつにする。revolution (記事のマージ) と revolution-templates
    // (一覧の YAML のマージ) の workflow は、GitHub の concurrency では互いを待たない。並ぶと、両方が同じ
    // 開催を「無い」と読んで insert し、後の方が (event_id, slug) の一意制約で失敗する。
    // スナップショットはロックを取った後に読む。ロックは接続が閉じると外れる (session pooler で 1 対 1)
    if (!DRY_RUN) {
      lockConnection = await client.reserve();
      await lockConnection`select pg_advisory_lock(${INGEST_ADVISORY_LOCK_KEY})`;
    }
    const snapshot = await fetchSnapshot(db);
    const plan = planIngest(articles, snapshot);
    const summary = summarizeQueue(plan.queue);
    printPlan(plan, summary);
    writeGithubOutput(summary);

    if (plan.queue.length > 0) {
      writeFileSync('ingest-queue.json', `${JSON.stringify(plan.queue, null, 2)}\n`);
      console.log(`::warning::人手キュー ${describeQueue(plan, summary)} (ingest-queue.json / Job Summary を確認)`);
    }

    if (DRY_RUN) {
      writeGithubSummary(plan, summary, '**dry-run のため書き込みは行っていません。**');
      console.log('\n(--dry-run のため書き込みは行いません)');
      return;
    }

    const result = await executePlan(db, plan);
    console.log('--- 実行結果 ---');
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
    // ロックを持った接続も、client.end() で閉じる時にロックごと外れる
    lockConnection?.release();
    await client.end();
  }
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error));
});
