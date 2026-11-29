import 'server-only';

import * as Sentry from '@sentry/nextjs';
import { OccurrenceViewSchema } from '@revolution/schemas/occurrence';
import { VenueSchema as VenueRowSchema } from '@revolution/schemas/venue';
import { unstable_cache } from 'next/cache';
import { z } from 'zod';

import {
  EVENT_LIST_COLUMNS,
  EventListRowSchema,
  parseEmbeddedEventTitles,
} from '@/lib/event/contracts';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchAllRows } from '@/lib/supabase/paginate';
import { createPublicClient, hasPublicSupabaseCredentials } from '@/lib/supabase/public';

import { facetNames, type SearchIndex, type SearchOccurrence } from './search';

/**
 * 検索 (`/search`) が使う、公開済みの開催の全件と別名 (Layer 2)。
 *
 * - 開催は公開のクライアントで読む (RLS で、確認済みの開催だけが見える)
 * - 作品と会場の別名は anon に非公開 (RLS `USING (false)`、2026-08-02 BOSS 確定) なので、
 *   管理クライアントでサーバーの中だけで読み、照合にだけ使う。画面には出さない
 *   (口コミを書く開催を選ぶ画面 `lib/reviews/picker.ts` と同じ扱い)。読めない時は別名なしで探す
 * - 2 分ごとに読み直す (ほかのページの `revalidate = 120` と揃える)。検索のたびに全件を読まない
 *
 * ⚠️ 全件を 1 つのキャッシュの項目に入れている。Vercel の Data Cache は 1 項目 2 MB までで、超えると黙って
 *    キャッシュされなくなり、検索のたびに全件を読み直す (https://vercel.com/docs/data-cache の Limits)。
 *    2026-11-30 の本番は開催 33 件で遠いが、開催が数千件に近づいたら DB の検索へ移す (one-more-time #432)
 */

const SearchRowSchema = OccurrenceViewSchema.pick({
  id: true,
  eventId: true,
  slug: true,
  status: true,
  startsOn: true,
  endsOn: true,
  ratingSum: true,
  ratingCount: true,
  venueLabel: true,
}).extend({
  venues: VenueRowSchema.pick({ slug: true, name: true, prefecture: true, city: true }).nullable(),
  events: EventListRowSchema.nullable(),
});

const SEARCH_COLUMNS =
  'id, eventId:event_id, slug, status, startsOn:starts_on, endsOn:ends_on, ' +
  'ratingSum:rating_sum, ratingCount:rating_count, venueLabel:venue_label, ' +
  'venues(slug, name, prefecture, city), ' +
  `events(${EVENT_LIST_COLUMNS})`;

/** 別名の行。埋め込みは配列で返ることもあるので両方を受ける */
const AliasRowSchema = z.object({
  alias: z.string(),
  owner: z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() }))]).nullable(),
});

function toSearchOccurrence(row: z.infer<typeof SearchRowSchema>): SearchOccurrence[] {
  // 企画が引けない開催は、種別が分からず URL を作れないので落とす (トップの rail と同じ)
  if (row.events === null) return [];
  return [
    {
      id: row.id,
      eventId: row.eventId,
      slug: row.slug,
      status: row.status,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      ratingSum: row.ratingSum,
      ratingCount: row.ratingCount,
      eventName: row.events.name,
      primaryCategory: row.events.primaryCategory,
      titles: parseEmbeddedEventTitles(row.events.eventTitles),
      venueSlug: row.venues?.slug ?? null,
      venueName: row.venues?.name ?? row.venueLabel,
      prefecture: row.venues?.prefecture ?? null,
      city: row.venues?.city ?? null,
    },
  ];
}

/** 別名を slug ごとにまとめる。読めない時は空 (別名なしで探す) */
async function loadAliases(
  table: 'title_aliases' | 'venue_aliases'
): Promise<Record<string, string[]>> {
  const admin = createAdminClient();
  if (!admin) return {};
  const owner = table === 'title_aliases' ? 'owner:titles(slug)' : 'owner:venues(slug)';
  try {
    const rows = await fetchAllRows({
      label: table,
      fetchPage: (from, to) => admin.from(table).select(`alias, ${owner}`).order('alias').range(from, to),
    });
    const aliases: Record<string, string[]> = {};
    for (const row of z.array(AliasRowSchema).parse(rows)) {
      const owners = Array.isArray(row.owner) ? row.owner : row.owner ? [row.owner] : [];
      for (const { slug } of owners) (aliases[slug] ??= []).push(row.alias);
    }
    return aliases;
  } catch (error) {
    // 別名が読めなくても検索は使える。運用で気付けるように Sentry に送る
    Sentry.captureException(error, { tags: { query: table } });
    return {};
  }
}

async function loadSearchIndexUncached(): Promise<SearchIndex> {
  if (!hasPublicSupabaseCredentials()) {
    return { occurrences: [], titleAliases: {}, venueAliases: {}, names: facetNames([]) };
  }
  const supabase = createPublicClient();
  const [rows, titleAliases, venueAliases] = await Promise.all([
    fetchAllRows({
      label: 'search occurrences',
      fetchPage: (from, to) =>
        supabase.from('occurrence_view').select(SEARCH_COLUMNS).order('id').range(from, to),
    }),
    loadAliases('title_aliases'),
    loadAliases('venue_aliases'),
  ]);
  const occurrences = z.array(SearchRowSchema).parse(rows).flatMap(toSearchOccurrence);
  return { occurrences, titleAliases, venueAliases, names: facetNames(occurrences) };
}

/** 検索の対象 (公開済みの開催の全件と別名)。2 分ごとに読み直す */
export const loadSearchIndex = unstable_cache(loadSearchIndexUncached, ['search-index'], {
  revalidate: 120,
});
