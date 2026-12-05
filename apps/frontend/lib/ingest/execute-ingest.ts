/**
 * occurrence 取り込みの実行層 (Layer 2、外部副作用境界)
 *
 * `plan-ingest.ts` (純粋関数) が算出した実行計画を Supabase (staging / production) へ書く。
 * - snapshot 取得と書き込みだけを担い、判断ロジックは持たない
 * - **event 単位のトランザクション**: 1 event の失敗が他 event の取り込みを止めない
 * - 冪等: events は slug、occurrences は (event_id, slug) を自然キーに upsert
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/postgres-js';

import { categories } from '@revolution/schemas/db/categories';
import { eventCategories } from '@revolution/schemas/db/event-categories';
import { eventTitles } from '@revolution/schemas/db/event-titles';
import { events } from '@revolution/schemas/db/events';
import { occurrences } from '@revolution/schemas/db/occurrences';
import { titleAliases } from '@revolution/schemas/db/title-aliases';
import { titles } from '@revolution/schemas/db/titles';
import { venueAliases } from '@revolution/schemas/db/venue-aliases';
import { venues } from '@revolution/schemas/db/venues';

import type { TitleMedia } from '@revolution/schemas/media-type';

import type { IngestPlan, MasterSnapshot } from './plan-ingest';
import type { TitleAdditionPlan } from './plan-title-additions';
import { unionMedia } from './title-media-sql';

type Db = ReturnType<typeof drizzle>;

export async function fetchSnapshot(db: Db): Promise<MasterSnapshot> {
  const [categoryRows, titleRows, titleAliasRows, venueRows, venueAliasRows, eventRows, occurrenceRows] =
    await Promise.all([
      db.select({ id: categories.id, slug: categories.slug }).from(categories),
      db.select({ id: titles.id, slug: titles.slug }).from(titles),
      db.select({ alias: titleAliases.alias, titleId: titleAliases.titleId }).from(titleAliases),
      db.select({ id: venues.id, slug: venues.slug }).from(venues),
      db.select({ alias: venueAliases.alias, venueId: venueAliases.venueId }).from(venueAliases),
      db.select({ id: events.id, slug: events.slug }).from(events),
      db
        .select({
          eventId: occurrences.eventId,
          slug: occurrences.slug,
          startsOn: occurrences.startsOn,
          endsOn: occurrences.endsOn,
          verified: occurrences.verified,
        })
        .from(occurrences),
    ]);

  const venueSlugById = new Map(venueRows.map((v) => [v.id, v.slug]));
  const eventSlugById = new Map(eventRows.map((e) => [e.id, e.slug]));

  const existingOccurrences = new Map<
    string,
    Array<{ slug: string; startsOn: string | null; endsOn: string | null; verified: boolean }>
  >();
  for (const row of occurrenceRows) {
    const eventSlug = eventSlugById.get(row.eventId);
    if (eventSlug === undefined) continue;
    const rows = existingOccurrences.get(eventSlug) ?? [];
    rows.push({ slug: row.slug, startsOn: row.startsOn, endsOn: row.endsOn, verified: row.verified });
    existingOccurrences.set(eventSlug, rows);
  }

  return {
    categoryIdBySlug: new Map(categoryRows.map((c) => [c.slug, c.id])),
    titleIdBySlug: new Map(titleRows.map((t) => [t.slug, t.id])),
    titleIdByAlias: new Map(titleAliasRows.map((a) => [a.alias, a.titleId])),
    venueIdBySlug: new Map(venueRows.map((v) => [v.slug, v.id])),
    venueByAlias: new Map(
      venueAliasRows
        .filter((a) => venueSlugById.has(a.venueId))
        .map((a) => [a.alias, { id: a.venueId, slug: venueSlugById.get(a.venueId)! }]),
    ),
    existingOccurrences,
  };
}

export interface ExecuteResult {
  eventsUpserted: number;
  occurrencesInserted: number;
  occurrencesUpdated: number;
  eventTitlesUpserted: number;
  eventCategoriesUpserted: number;
  /**
   * event 単位の失敗 (他 event は続行済み)。ここではリトライしない —
   * 取り込みは冪等なので、回復は再実行 (workflow_dispatch / CLI) に委ねる (runbook §5.1)
   */
  failures: Array<{ eventSlug: string; message: string }>;
}

export async function executePlan(db: Db, plan: IngestPlan): Promise<ExecuteResult> {
  const result: ExecuteResult = {
    eventsUpserted: 0,
    occurrencesInserted: 0,
    occurrencesUpdated: 0,
    eventTitlesUpserted: 0,
    eventCategoriesUpserted: 0,
    failures: [],
  };

  for (const plannedEvent of plan.events) {
    const eventSlug = plannedEvent.slug;
    try {
      await db.transaction(async (tx) => {
        const [eventRow] = await tx
          .insert(events)
          .values({
            slug: plannedEvent.slug,
            name: plannedEvent.name,
            primaryCategoryId: plannedEvent.primaryCategoryId,
            officialUrl: plannedEvent.officialUrl,
          })
          .onConflictDoUpdate({
            target: events.slug,
            set: {
              // name / primaryCategoryId は「記事側が正」なので毎回同期する。
              // officialUrl は occurrences 側の冪等規則と同じく null で既存の
              // 確定値を消さない (記事再生成で URL が一時的に落ちても巻き戻さない)
              name: sql`excluded.name`,
              primaryCategoryId: sql`excluded.primary_category_id`,
              officialUrl: sql`coalesce(excluded.official_url, ${events.officialUrl})`,
            },
          })
          .returning({ id: events.id });
        result.eventsUpserted += 1;
        const eventId = eventRow.id;

        const titlePairs = plan.eventTitles.filter((p) => p.eventSlug === eventSlug);
        if (titlePairs.length > 0) {
          await tx
            .insert(eventTitles)
            .values(titlePairs.map((p) => ({ eventId, titleId: p.titleId })))
            .onConflictDoNothing();
          result.eventTitlesUpserted += titlePairs.length;
        }

        const categoryPairs = plan.eventCategories.filter((p) => p.eventSlug === eventSlug);
        if (categoryPairs.length > 0) {
          await tx
            .insert(eventCategories)
            .values(categoryPairs.map((p) => ({ eventId, categoryId: p.categoryId })))
            .onConflictDoNothing();
          result.eventCategoriesUpserted += categoryPairs.length;
        }

        for (const occurrence of plan.occurrences.filter((o) => o.eventSlug === eventSlug)) {
          if (occurrence.action === 'insert') {
            // 計画は insert でも、同じ DB に別の取り込み (revolution と revolution-templates の workflow は
            // GitHub の concurrency で互いを待たない) が先に同じ開催を入れていることがある。一意キー
            // (event_id, slug) で衝突したら、update の枝と同じ列を書く
            await tx
              .insert(occurrences)
              .values({
                eventId,
                venueId: occurrence.venueId,
                venueLabel: occurrence.venueLabel,
                slug: occurrence.slug,
                startsOn: occurrence.startsOn,
                endsOn: occurrence.endsOn,
                verified: occurrence.verified,
              })
              .onConflictDoUpdate({
                target: [occurrences.eventId, occurrences.slug],
                set: {
                  venueId: sql`excluded.venue_id`,
                  venueLabel: sql`excluded.venue_label`,
                  startsOn: sql`excluded.starts_on`,
                  endsOn: sql`excluded.ends_on`,
                  verified: sql`excluded.verified`,
                },
              });
            result.occurrencesInserted += 1;
          } else {
            await tx
              .update(occurrences)
              .set({
                venueId: occurrence.venueId,
                venueLabel: occurrence.venueLabel,
                startsOn: occurrence.startsOn,
                endsOn: occurrence.endsOn,
                verified: occurrence.verified,
              })
              .where(and(eq(occurrences.eventId, eventId), eq(occurrences.slug, occurrence.slug)));
            result.occurrencesUpdated += 1;
          }
        }
      });
    } catch (error: unknown) {
      result.failures.push({
        eventSlug,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return result;
}

/**
 * 辞書から作る作品・改名する作品と、その別名を書く (2026-11-30)。1 つのトランザクションで書く。
 * 作品は slug、別名は alias を自然キーに、既にあれば何もしない (同時に走った取り込みや seed と重なっても冪等)。
 * 改名は、旧い slug の行があり新しい slug の行が無い時だけ行う。
 * @returns 作った作品と改名した作品の数 (既にあった物は数えない)
 */
export async function executeTitleAdditions(
  db: Db,
  plan: TitleAdditionPlan
): Promise<{ created: number; renamed: number }> {
  if (plan.titles.length === 0 && plan.renames.length === 0 && plan.titleAliases.length === 0) {
    return { created: 0, renamed: 0 };
  }
  return db.transaction(async (tx) => {
    let renamed = 0;
    for (const { from, to } of plan.renames) {
      const rows = await tx
        .update(titles)
        .set({ slug: to })
        .where(
          and(
            eq(titles.slug, from),
            sql`NOT EXISTS (SELECT 1 FROM ${titles} t WHERE t.slug = ${to})`
          )
        )
        .returning({ id: titles.id });
      renamed += rows.length;
    }
    const inserted =
      plan.titles.length > 0
        ? await tx
            .insert(titles)
            .values(plan.titles)
            .onConflictDoNothing({ target: titles.slug })
            .returning({ id: titles.id })
        : [];
    // 別名だけを足す作品 (辞書の作品が DB にもうある) も引く
    const slugs = [
      ...new Set([...plan.titles.map((t) => t.slug), ...plan.renames.map((r) => r.to), ...plan.titleAliases.map((a) => a.titleSlug)]),
    ];
    const rows = await tx
      .select({ id: titles.id, slug: titles.slug })
      .from(titles)
      .where(inArray(titles.slug, slugs));
    const idBySlug = new Map(rows.map((r) => [r.slug, r.id]));
    const aliasRows = plan.titleAliases.flatMap(({ alias, titleSlug }) => {
      const titleId = idBySlug.get(titleSlug);
      return titleId === undefined ? [] : [{ alias, titleId }];
    });
    if (aliasRows.length > 0) await tx.insert(titleAliases).values(aliasRows).onConflictDoNothing();
    return { created: inserted.length, renamed };
  });
}

/**
 * 作品 from を作品 into にまとめる (2026-12-02、シリーズは親の slug)。DB の関数 `private.merge_title` (migration 0036) を呼ぶ。
 *
 * - 企画の結び付き (event_titles) と別名 (title_aliases) を into へ移し (同じ企画が into にも結ばれていれば消す)、
 *   into の媒体を固定していなければ from の媒体を和集合で足し、from の行を消す
 * - 取り込み専用のロール ingest_writer に DELETE を持たせないため、DB の関数にまとめてある
 * - どの行をまとめるかは呼ぶ側が決める (seed は `planTitleRenames` で、作品名の照合を通った物だけ)。
 *   fromName は呼ぶ側が読んだ子の作品名で、行の作品名と違えば DB の関数が例外で止める
 *
 * @returns まとめたら true。from か into の行が無ければ何もせずに false (再実行しても同じ結果になる)
 */
export async function mergeTitleInto(
  db: Pick<Db, 'execute'>,
  { from, fromName, into }: { from: string; fromName: string; into: string }
): Promise<boolean> {
  const [row] = await db.execute<{ merged: boolean }>(
    sql`SELECT private.merge_title(${from}, ${fromName}, ${into}) AS merged`
  );
  return row?.merged === true;
}

/**
 * 作品の媒体に、記事から集めた媒体を和集合で足す (2026-11-30)。媒体を固定した作品 (media_locked) と、
 * もう全部持っている作品は書かない。
 * @returns 媒体が増えた作品の数
 */
export async function applyTitleMedia(
  db: Db,
  mediaByTitle: ReadonlyMap<number, TitleMedia[]>
): Promise<number> {
  if (mediaByTitle.size === 0) return 0;
  // 1 つのトランザクションで書く (途中で失敗した時に、一部の作品だけ書いた状態を残さない)
  return db.transaction(async (tx) => {
    let updated = 0;
    for (const [titleId, media] of mediaByTitle) {
      // drizzle は配列の値を ($1, $2) に展開するので、ARRAY[...] で組む
      const added = sql`ARRAY[${sql.join(
        media.map((value) => sql`${value}`),
        sql`, `
      )}]::text[]`;
      const rows = await tx
        .update(titles)
        .set({ media: unionMedia(sql`${titles.media}`, added) })
        .where(
          and(
            eq(titles.id, titleId),
            eq(titles.mediaLocked, false),
            sql`NOT (${titles.media} @> ${added})`
          )
        )
        .returning({ id: titles.id });
      updated += rows.length;
    }
    return updated;
  });
}
