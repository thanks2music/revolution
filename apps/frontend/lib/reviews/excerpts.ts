import {
  REVIEW_ATTENDANCES,
  REVIEW_FOOD_COST_BANDS,
  REVIEW_GOODS_COST_BANDS,
} from '@revolution/schemas/review';
import { z } from 'zod';

import { PRIMARY_CATEGORY_EMBED } from '@/lib/event/contracts';
import { getOccurrenceUrl } from '@/lib/event/event-url';
import { toAuthorName } from '@/lib/reviews/author';
import { parsePageParam } from '@/lib/reviews/paths';
import { createPublicClient, hasPublicSupabaseCredentials } from '@/lib/supabase/public';

/**
 * 開催のページの外に出す口コミ (one-more-time #173): #1 の新着・#4 の作品の口コミ・#5 の抜粋・口コミの一覧
 * (`/reviews`・`/titles/{slug}/reviews`)。開催のページの口コミ (`getOccurrenceReviews`) と違い、どの開催の
 * 口コミかを添え、写真は出さない (Figma の抜粋のカードは文字だけ)。
 *
 * 公開のクライアントで読む。RLS で、公開中で論理削除していない口コミと、確認済みの開催だけが見える。
 * ネタバレの口コミは、抜粋 (#5) では除き、新着と一覧では本文を出さない (`ReviewExcerptCard`)。
 */

/** #1 の新着の口コミの件数 (開催のページの新着と同じ) */
export const HOME_REVIEWS_LIMIT = 10;
/** #4・#5 の抜粋の件数 (Figma) */
export const EXCERPT_REVIEWS_LIMIT = 2;
/** 口コミの一覧の 1 ページの件数 */
export const REVIEW_LIST_PAGE_SIZE = 20;

const ExcerptRowSchema = z.object({
  id: z.number(),
  rating: z.number().int().min(1).max(5),
  body: z.string().nullable(),
  visited_month: z.string().nullable(),
  attendance: z.enum(REVIEW_ATTENDANCES).nullable(),
  food_cost_band: z.enum(REVIEW_FOOD_COST_BANDS).nullable(),
  goods_cost_band: z.enum(REVIEW_GOODS_COST_BANDS).nullable(),
  has_spoiler: z.boolean(),
  profiles: z
    .object({
      display_name: z.string().nullable(),
      username: z.string().nullable(),
      withdrawn_at: z.string().nullable(),
    })
    .nullable(),
  occurrence: z.object({
    slug: z.string(),
    venue_label: z.string().nullable(),
    venues: z.object({ name: z.string() }).nullable(),
    events: z.object({
      id: z.number(),
      name: z.string(),
      primaryCategory: z.object({ slug: z.string() }),
    }),
  }),
});

const EXCERPT_COLUMNS =
  'id, rating, body, visited_month, attendance, food_cost_band, goods_cost_band, has_spoiler, ' +
  'profiles!user_id(display_name, username, withdrawn_at), ' +
  'occurrence:occurrence_view!occurrence_id!inner(slug, venue_label, venues(name), ' +
  `events!inner(id, name, ${PRIMARY_CATEGORY_EMBED}))`;

export type ReviewExcerpt = {
  id: number;
  rating: number;
  body: string | null;
  /** 訪問の年月 (YYYY-MM) */
  visitedMonth: string | null;
  attendance: z.infer<typeof ExcerptRowSchema>['attendance'];
  foodCostBand: z.infer<typeof ExcerptRowSchema>['food_cost_band'];
  goodsCostBand: z.infer<typeof ExcerptRowSchema>['goods_cost_band'];
  hasSpoiler: boolean;
  /** 退会した会員・見えない会員は null */
  authorName: string | null;
  /** 「企画名 会場名」(会場が無ければ企画名だけ) */
  occurrenceName: string;
  occurrenceUrl: string;
};

export function toReviewExcerpt(row: z.infer<typeof ExcerptRowSchema>): ReviewExcerpt {
  const venueName = row.occurrence.venues?.name ?? row.occurrence.venue_label;
  const event = row.occurrence.events;
  return {
    id: row.id,
    rating: row.rating,
    body: row.body,
    visitedMonth: row.visited_month?.slice(0, 7) ?? null,
    attendance: row.attendance,
    foodCostBand: row.food_cost_band,
    goodsCostBand: row.goods_cost_band,
    hasSpoiler: row.has_spoiler,
    authorName: toAuthorName(row.profiles),
    occurrenceName: venueName ? `${event.name} ${venueName}` : event.name,
    occurrenceUrl: getOccurrenceUrl(
      { id: event.id, primaryCategory: event.primaryCategory },
      row.occurrence.slug
    ),
  };
}

export type ReviewExcerptPage = { reviews: ReviewExcerpt[]; total: number };

/**
 * 公開中の口コミを新しい順に読む。eventIds を渡すとその企画の開催の口コミだけ (#4 は作品の企画、#5 はその企画)。
 * occurrenceIds を渡すとその開催の口コミだけ (検索の結果)。
 * 件数を使わない所 (#1 の帯・#5 の抜粋) は withCount: false にして数えない (公開中の口コミ全体を数える問い合わせを省く)。
 * 最後のページより先を頼まれた時は null (一覧のページで 404 にする)。読めなかった時は投げる
 */
export async function listReviewExcerpts(input: {
  eventIds?: number[];
  /** その開催の口コミだけ (検索の結果の口コミ、one-more-time #427) */
  occurrenceIds?: number[];
  excludeSpoilers?: boolean;
  limit: number;
  /** 何件目から (0 始まり) */
  offset?: number;
  /** 総件数を数えるか (既定は数える)。数えない時の total は 0 */
  withCount?: boolean;
}): Promise<ReviewExcerptPage | null> {
  if (!hasPublicSupabaseCredentials()) return { reviews: [], total: 0 };
  if (input.eventIds?.length === 0 || input.occurrenceIds?.length === 0) {
    return { reviews: [], total: 0 };
  }
  const offset = input.offset ?? 0;

  let query = createPublicClient()
    .from('reviews')
    .select(EXCERPT_COLUMNS, input.withCount === false ? undefined : { count: 'exact' })
    .eq('status', 'published')
    .is('deleted_at', null);
  if (input.eventIds) query = query.in('occurrence.event_id', input.eventIds);
  if (input.occurrenceIds) query = query.in('occurrence_id', input.occurrenceIds);
  if (input.excludeSpoilers) query = query.eq('has_spoiler', false);
  const result = await query
    .order('submitted_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + input.limit - 1);
  // 件数を数える時、範囲が行を超えると PostgREST は 416 (PGRST103) を返す = 最後のページより先
  if (result.error?.code === 'PGRST103') return null;
  if (result.error) throw new Error(`failed to load review excerpts: ${result.error.message}`);

  return {
    reviews: z
      .array(ExcerptRowSchema)
      .parse(result.data ?? [])
      .map(toReviewExcerpt),
    total: result.count ?? 0,
  };
}

export type ReviewListPage = ReviewExcerptPage & { page: number; totalPages: number };

/**
 * 口コミの一覧 (⑨ R1・R2) の 1 ページ。`?page=` が正の整数でない時と、最後のページより先は null (404)。
 * 0 件の時の 1 ページ目は空のページ (「まだ口コミはありません」を出す)
 */
export async function loadReviewListPage(
  rawPage: string | string[] | undefined,
  eventIds?: number[]
): Promise<ReviewListPage | null> {
  const page = parsePageParam(rawPage);
  if (page === null) return null;
  const result = await listReviewExcerpts({
    eventIds,
    limit: REVIEW_LIST_PAGE_SIZE,
    offset: (page - 1) * REVIEW_LIST_PAGE_SIZE,
  });
  if (!result) return null;
  const totalPages = Math.max(1, Math.ceil(result.total / REVIEW_LIST_PAGE_SIZE));
  if (page > totalPages) return null;
  return { ...result, page, totalPages };
}
