/**
 * titles / venues マスタ (作品と会場の一覧) の seed スクリプト
 *
 * revolution-templates の YAML (真実源) を読み、Supabase (staging / production) へ upsert する。
 * 記事のマージと templates の YAML のマージで、CI (composite action `.github/actions/sync-and-ingest`)
 * が取り込みの前に回す。ローカルからも同じ形で実行できる。
 * S3 (occurrence 取り込み) の案 B「venues マスタを先に seed し venue_aliases で
 * venue_label を解決する」(2026-08-20 BOSS 確定) の前段。
 *
 * 使い方:
 *   TEMPLATES_SOURCE_PATH=/path/to/revolution-templates \
 *   SEED_DATABASE_URL='postgresql://...pooler...:5432/postgres' \
 *   pnpm seed:masters [--dry-run] [--verify] [--show-renames]
 *
 * - `SEED_DATABASE_URL` は**あえて専用の env 名**にしている (`DATABASE_URL` に
 *   フォールバックしない)。`.env.local` の値で意図しない DB へ書く事故を防ぐため、
 *   毎回 inline で渡す運用 (lib/db/migrate.ts の MIGRATION_DATABASE_URL と同じ発想)。
 * - ログに別名 (private の辞書の中身) の文字列は出さない。CI の public な GitHub Actions のログは
 *   ログインした誰でも読めるため。出すのは件数と、作品・会場の名前と slug (サイトに出る値) だけ
 * - `--dry-run`: DB へ接続せず、実行計画 (件数と内訳) だけを表示する
 * - `--verify`: seed 後の検証。article-index.json の全 venue_label / title_slugs が
 *   マスタで解決できるかを DB 照合で報告する (書き込みなし)
 * - `--show-renames`: DB を読んで titles の改名・統合の計画だけを表示する (書き込みなし)
 * - titles の改名: 辞書で slug を変えた作品は、旧 slug を slug の形の alias に残す。DB にその旧 slug の
 *   行があれば、upsert の前に新しい slug へ改名する (企画との結び付きを保つため。`planTitleRenames`)
 * - titles の統合: 新しい slug の行が既にある (シリーズを親にまとめた) 時は、旧 slug の行の企画と別名を
 *   その行へ移し、旧 slug の行を消す (`mergeTitleInto`、2026-12-02)
 * - 冪等: slug / alias を自然キーに upsert。再実行しても重複しない
 * - 停止条件 (exit 1): YAML の形式違反 / 別エンティティ間 alias 衝突 (naming doc §3 帰結 3) /
 *   既存 alias 行が別エンティティを指している (黙って付け替えない)
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { load as yamlLoad } from 'js-yaml';
import postgres from 'postgres';

import { titleAliases } from '@revolution/schemas/db/title-aliases';
import { titles } from '@revolution/schemas/db/titles';
import { venueAliases } from '@revolution/schemas/db/venue-aliases';
import { venues } from '@revolution/schemas/db/venues';

import {
  buildMasterSeed,
  planTitleRenames,
  type SeedPlan,
  type TitleRenamePlan,
  type TitleRomajiYaml,
  type VenueMasterYaml,
} from '../lib/ingest/build-master-seed';
import { mergeTitleInto } from '../lib/ingest/execute-ingest';
import { normalizeAlias } from '@revolution/schemas/normalize-alias';
import { unionMedia } from '../lib/ingest/title-media-sql';

const DRY_RUN = process.argv.includes('--dry-run');
const VERIFY = process.argv.includes('--verify');
const SHOW_RENAMES = process.argv.includes('--show-renames');


/** DB の titles と照らして改名の計画を作る (読むだけ) */
async function planRenames(
  db: Pick<ReturnType<typeof drizzle>, 'select'>,
  plan: SeedPlan,
): Promise<TitleRenamePlan> {
  const slugs = [...new Set(plan.titleRenameCandidates.flatMap((c) => [c.slug, ...c.oldSlugs]))];
  const existing =
    slugs.length > 0
      ? await db.select({ slug: titles.slug, name: titles.name }).from(titles).where(inArray(titles.slug, slugs))
      : [];
  return planTitleRenames(plan.titleRenameCandidates, new Map(existing.map((r) => [r.slug, r.name])));
}

const renameLine = (r: TitleRenamePlan['renames'][number]) => `titles の改名: ${r.from} → ${r.to}`;
const mergeLine = (m: TitleRenamePlan['merges'][number]) => `titles の統合: ${m.from} → ${m.into}`;

function printRenames(renames: TitleRenamePlan): void {
  for (const error of renames.errors) console.error(`  - ${error}`);
  if (renames.renames.length === 0 && renames.merges.length === 0) console.log('titles の改名・統合: なし');
  for (const r of renames.renames) console.log(renameLine(r));
  for (const m of renames.merges) console.log(mergeLine(m));
}

function fail(message: string): never {
  console.error(`\n❌ ${message}`);
  process.exit(1);
}

function loadYamlFile<T>(path: string): T {
  return yamlLoad(readFileSync(path, 'utf8')) as T;
}

function requireEnv(name: string, hint: string): string {
  const value = process.env[name];
  if (!value) fail(`${name} が未設定です。${hint}`);
  return value;
}

async function main(): Promise<void> {
  const templatesPath = requireEnv(
    'TEMPLATES_SOURCE_PATH',
    'revolution-templates のローカルパスを inline で渡してください。',
  );
  const configDir = resolve(templatesPath, 'ai-writer/config');

  const titleYaml = loadYamlFile<TitleRomajiYaml>(resolve(configDir, 'title-romaji-mapping.yaml'));
  const venueYaml = loadYamlFile<VenueMasterYaml>(resolve(configDir, 'venue-master.yaml'));

  const generatedPath = resolve(configDir, 'title-romaji-mapping.generated.yaml');
  const generatedTitleYaml = existsSync(generatedPath) ? loadYamlFile<TitleRomajiYaml>(generatedPath) : undefined;
  const plan = buildMasterSeed(titleYaml, venueYaml, generatedTitleYaml);

  console.log('--- seed 実行計画 ---');
  console.log(
    `titles:        ${plan.titles.length} 件 (kind か media のある手書きのエントリ。media を固定: ${plan.titles.filter((t) => t.mediaLocked).length} 件)`,
  );
  console.log(`title_aliases: ${plan.titleAliases.length} 件 (正規化済み)`);
  console.log(`venues:        ${plan.venues.length} 件`);
  console.log(`venue_aliases: ${plan.venueAliases.length} 件 (正規化済み)`);

  if (plan.errors.length > 0) {
    for (const error of plan.errors) console.error(`  - ${error}`);
    fail(`YAML の形式違反 ${plan.errors.length} 件。seed を中止します。`);
  }
  if (plan.collisions.length > 0) {
    for (const c of plan.collisions) {
      console.error(`  - ${c.table}: 1 つの別名が複数エンティティを指す: ${c.slugs.join(', ')}`);
    }
    fail(
      `別エンティティ間の alias 衝突 ${plan.collisions.length} 件 (naming doc §3 帰結 3)。人手で解決してください。`,
    );
  }

  if (DRY_RUN) {
    if (VERIFY) {
      console.log('⚠️ --verify は DB 照合が必要なため --dry-run と併用できません (無視します)');
    }
    console.log('\n(--dry-run のため DB へは接続しません)');
    return;
  }

  const dbUrl = requireEnv(
    'SEED_DATABASE_URL',
    '書き込み先の Session/Transaction pooler URL を inline で渡してください (DATABASE_URL へはフォールバックしません)。',
  );
  const client = postgres(dbUrl, { prepare: false });
  const db = drizzle(client);

  try {
    if (VERIFY) {
      await runVerify(db);
      return;
    }
    if (SHOW_RENAMES) {
      printRenames(await planRenames(db, plan));
      console.log('\n(--show-renames のため書き込みはしていません)');
      return;
    }

    await db.transaction(async (tx) => {
      // --- titles の改名 (辞書で slug を変えた作品。旧 slug の行を新しい slug にする) ---
      // upsert より先に行う。後だと新しい slug の行が別に insert され、企画と結び付いた旧い行が残る
      const renames = await planRenames(tx, plan);
      if (renames.errors.length > 0) {
        printRenames(renames);
        throw new Error(`titles の改名・統合を決められない ${renames.errors.length} 件 (人手で解決してください)`);
      }
      for (const r of renames.renames) {
        await tx.update(titles).set({ slug: r.to }).where(eq(titles.slug, r.from));
        console.log(renameLine(r));
      }
      // --- titles の統合 (シリーズを親にまとめた作品。子の行の企画と別名を親へ移し、子の行を消す。2026-12-02) ---
      // 改名の後、別名の upsert の前に行う (子の行の別名が残ると、別名の衝突の確認で止まる)
      for (const m of renames.merges) {
        // 計画を作った後に行が消えていたら止める (黙って飛ばすと、子の行の別名が後の衝突の確認で別の理由に見える)
        if (!(await mergeTitleInto(tx, m))) throw new Error(`titles の統合ができない (行が無い): ${m.from} → ${m.into}`);
        console.log(mergeLine(m));
      }

      // --- titles (自然キー: slug)。drizzle は values([]) で throw するため空配列を避ける
      // (kind 未付与の YAML で実行した場合など、0 件は正常系) ---
      const titleRows =
        plan.titles.length > 0
          ? await tx
              .insert(titles)
              .values(plan.titles)
              .onConflictDoUpdate({
                target: titles.slug,
                set: {
                  name: sql`excluded.name`,
                  kind: sql`excluded.kind`,
                  // 手書きの media がある作品は置き換えて固定する。無い作品は、取り込みが貯めた媒体に kind から写した
                  // 値を足す (貯めた媒体を消さない)
                  media: sql`CASE WHEN excluded.media_locked THEN excluded.media ELSE ${unionMedia(sql`"titles"."media"`, sql`excluded.media`)} END`,
                  mediaLocked: sql`excluded.media_locked`,
                },
              })
              .returning({ id: titles.id, slug: titles.slug })
          : [];
      const titleIdBySlug = new Map(titleRows.map((r) => [r.slug, r.id]));

      // --- venues (自然キー: slug) ---
      const venueRows =
        plan.venues.length > 0
          ? await tx
              .insert(venues)
              .values(plan.venues)
              .onConflictDoUpdate({
                target: venues.slug,
                set: {
                  name: sql`excluded.name`,
                  prefecture: sql`excluded.prefecture`,
                  city: sql`excluded.city`,
                  address: sql`excluded.address`,
                },
              })
              .returning({ id: venues.id, slug: venues.slug })
          : [];
      const venueIdBySlug = new Map(venueRows.map((r) => [r.slug, r.id]));

      // --- aliases: 既存行が別エンティティを指していたら停止 (黙って付け替えない) ---
      const titleAliasRows = plan.titleAliases.map((a) => ({
        alias: a.alias,
        titleId: titleIdBySlug.get(a.titleSlug)!,
      }));
      const existingTitleAliases = await tx
        .select({ alias: titleAliases.alias, titleId: titleAliases.titleId })
        .from(titleAliases)
        .where(inArray(titleAliases.alias, titleAliasRows.map((a) => a.alias)));
      const titleConflicts = existingTitleAliases.filter((existing) => {
        const planned = titleAliasRows.find((a) => a.alias === existing.alias);
        return planned !== undefined && planned.titleId !== existing.titleId;
      });
      if (titleConflicts.length > 0) {
        throw new Error(
          `title_aliases の既存行が別 title を指しています (付け替えは人手判断): ${titleConflicts.length} 件`,
        );
      }
      if (titleAliasRows.length > 0) {
        await tx.insert(titleAliases).values(titleAliasRows).onConflictDoNothing();
      }

      const venueAliasRows = plan.venueAliases.map((a) => ({
        alias: a.alias,
        venueId: venueIdBySlug.get(a.venueSlug)!,
      }));
      const existingVenueAliases = await tx
        .select({ alias: venueAliases.alias, venueId: venueAliases.venueId })
        .from(venueAliases)
        .where(inArray(venueAliases.alias, venueAliasRows.map((a) => a.alias)));
      const venueConflicts = existingVenueAliases.filter((existing) => {
        const planned = venueAliasRows.find((a) => a.alias === existing.alias);
        return planned !== undefined && planned.venueId !== existing.venueId;
      });
      if (venueConflicts.length > 0) {
        throw new Error(
          `venue_aliases の既存行が別 venue を指しています (付け替えは人手判断): ${venueConflicts.length} 件`,
        );
      }
      if (venueAliasRows.length > 0) {
        await tx.insert(venueAliases).values(venueAliasRows).onConflictDoNothing();
      }
    });

    console.log('\n✅ seed 完了 (冪等 upsert)。--verify で解決率を確認できます。');
  } finally {
    await client.end();
  }
}

/**
 * article-index.json の全 venue_label / title_slugs がマスタで解決できるかを検証する。
 * S3 ingest と同じ解決順 (slug 直接一致 → 正規化して aliases 一致) を先取りした確認。
 */
async function runVerify(db: ReturnType<typeof drizzle>): Promise<void> {
  interface ArticleIndex {
    articles: Array<{
      slug: string;
      event_data?: {
        title_slugs?: string[];
        occurrences?: Array<{ venue_label: string | null }>;
      };
    }>;
  }
  // pnpm script 経由の実行前提 (cwd = apps/frontend)
  const index = JSON.parse(
    readFileSync(resolve(process.cwd(), 'lib/mdx/article-index.json'), 'utf8'),
  ) as ArticleIndex;

  const titleSlugSet = new Set(
    (await db.select({ slug: titles.slug }).from(titles)).map((r) => r.slug),
  );
  const titleAliasSet = new Set(
    (await db.select({ alias: titleAliases.alias }).from(titleAliases)).map((r) => r.alias),
  );
  const venueAliasSet = new Set(
    (await db.select({ alias: venueAliases.alias }).from(venueAliases)).map((r) => r.alias),
  );

  let unresolved = 0;
  for (const article of index.articles) {
    for (const slug of article.event_data?.title_slugs ?? []) {
      const hit = titleSlugSet.has(slug) || titleAliasSet.has(normalizeAlias(slug));
      if (!hit) {
        unresolved += 1;
        console.log(`  ✗ title 未解決: "${slug}" (記事 ${article.slug})`);
      }
    }
    for (const occurrence of article.event_data?.occurrences ?? []) {
      if (occurrence.venue_label === null) continue;
      const hit = venueAliasSet.has(normalizeAlias(occurrence.venue_label));
      if (!hit) {
        unresolved += 1;
        console.log(`  ✗ venue 未解決: "${occurrence.venue_label}" (記事 ${article.slug})`);
      }
    }
  }

  if (unresolved === 0) {
    console.log('\n✅ verify: article-index.json の title / venue はすべて解決できます。');
  } else {
    console.log(
      `\n⚠️ verify: 未解決 ${unresolved} 件。取り込み時は人手キューへ落ちます (期待値: OH MY CAFE の 1 件)。`,
    );
  }
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error));
});
