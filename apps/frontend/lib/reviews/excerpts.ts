import {
  REVIEW_ATTENDANCES,
  REVIEW_FOOD_COST_BANDS,
  REVIEW_GOODS_COST_BANDS,
} from '@revolution/schemas/review';
import { z } from 'zod';

import { PRIMARY_CATEGORY_EMBED } from '@/lib/event/contracts';
import { getOccurrenceUrl } from '@/lib/event/event-url';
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
  const author = row.profiles;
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
    authorName:
      author && !author.withdrawn_at ? (author.display_name ?? author.username ?? null) : null,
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
 * 読めなかった時は投げる (呼び出し側が、ページごと落とすか欄だけを出さないかを決める)
 */
export async function listReviewExcerpts(input: {
  eventIds?: number[];
  excludeSpoilers?: boolean;
  limit: number;
  /** 何件目から (0 始まり) */
  offset?: number;
}): Promise<ReviewExcerptPage> {
  if (!hasPublicSupabaseCredentials()) return { reviews: [], total: 0 };
  if (input.eventIds?.length === 0) return { reviews: [], total: 0 };
  const offset = input.offset ?? 0;

  let query = createPublicClient()
    .from('reviews')
    .select(EXCERPT_COLUMNS, { count: 'exact' })
    .eq('status', 'published')
    .is('deleted_at', null);
  if (input.eventIds) query = query.in('occurrence.event_id', input.eventIds);
  if (input.excludeSpoilers) query = query.eq('has_spoiler', false);
  const result = await query
    .order('submitted_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + input.limit - 1);
  // 最後より先のページ: PostgREST は件数を数える時、範囲が行を超えると 416 (PGRST103) を返す。
  // 空のページとして返し、ページの側で 404 にする (件数は 0 にし、1 ページ目より先を無いページにする)
  if (result.error?.code === 'PGRST103') return { reviews: [], total: 0 };
  if (result.error) throw new Error(`failed to load review excerpts: ${result.error.message}`);

  return {
    reviews: z
      .array(ExcerptRowSchema)
      .parse(result.data ?? [])
      .map(toReviewExcerpt),
    total: result.count ?? 0,
  };
}
