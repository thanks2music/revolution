import { reviewSectionMode } from '@revolution/reviews/eligibility';
import type { OccurrenceStatus } from '@revolution/schemas/occurrence';
import * as Sentry from '@sentry/nextjs';

import { summarizeStatusCounts, type StatusCount } from '@/lib/occurrence/status';
import { loadPhotoCounts, type CardRating } from '@/lib/reviews/card-rating';
import {
  EXCERPT_REVIEWS_LIMIT,
  listReviewExcerpts,
  type ReviewExcerpt,
} from '@/lib/reviews/excerpts';
import { averageOf, loadStatRows, toReviewStats, type ReviewStats } from '@/lib/reviews/stats';
import { createPublicClient, hasPublicSupabaseCredentials } from '@/lib/supabase/public';

/**
 * 企画のページの口コミ (Figma 5 「企画全体のサマリ」「行った人のデータ」「口コミの抜粋」、one-more-time #173)。
 * 全会場の口コミをまとめる。数えるのはページに出ている (確認済みの) 開催の口コミだけ。
 */
export type EventReviewSummary = {
  /** 合算に入る会場の数 (口コミを書ける、開催中・終了の会場) */
  venueCount: number;
  /** 開催の内訳 (表示順、0 件の状態は除く) */
  statusCounts: StatusCount[];
  /** 全会場の星の平均 (小数 1 桁)。0 件なら null */
  ratingAverage: number | null;
  ratingCount: number;
  /**
   * 全会場の写真の枚数 (ネタバレ・非公開を除く)。読めなかった時は null。カードの枚数は終わった開催だけに
   * 出すが、企画全体の「投稿写真」は開催中の会場の写真も数える (Figma 5 の企画全体のサマリ)
   */
  photoCount: number | null;
  /** 会場ごとの平均の幅。評価のある会場が 2 つ以上の時だけ */
  ratingRange: { min: number; max: number } | null;
  /** 全会場の「行った人のデータ」 */
  stats: ReviewStats;
  /** 口コミの抜粋 (ネタバレを除く、新しい順) */
  excerpts: ReviewExcerpt[];
};

type SummaryOccurrence = {
  id: number;
  status: OccurrenceStatus;
  ratingSum: number;
  ratingCount: number;
  rating?: CardRating;
};

/** 会場ごとの平均の幅 (カードに評価が出ている会場だけ)。2 会場以上ある時だけ */
export function ratingRangeOf(occurrences: SummaryOccurrence[]): EventReviewSummary['ratingRange'] {
  const averages = occurrences.flatMap(occurrence =>
    occurrence.rating?.kind === 'rated' ? [occurrence.rating.average] : []
  );
  if (averages.length < 2) return null;
  return { min: Math.min(...averages), max: Math.max(...averages) };
}

/**
 * 企画のページの口コミをまとめて読む。どれかが読めなくても、ページと他の欄は出す (読めない物は Sentry へ)
 */
export async function getEventReviewSummary(
  eventId: number,
  occurrences: SummaryOccurrence[]
): Promise<EventReviewSummary> {
  const counts: Partial<Record<OccurrenceStatus, number>> = {};
  for (const { status } of occurrences) counts[status] = (counts[status] ?? 0) + 1;
  const ratingCount = occurrences.reduce((sum, occurrence) => sum + occurrence.ratingCount, 0);
  const base = {
    venueCount: occurrences.filter(o => reviewSectionMode(o.status) === 'full').length,
    statusCounts: summarizeStatusCounts(counts),
    ratingAverage: averageOf(occurrences),
    ratingCount,
    ratingRange: ratingRangeOf(occurrences),
  };
  const reviewed = occurrences.filter(occurrence => occurrence.ratingCount > 0).map(o => o.id);
  const credentials = hasPublicSupabaseCredentials();
  if (!credentials || reviewed.length === 0) {
    // 資格情報の無いビルドでは読めないので、写真の枚数は「読めなかった」(null) として出さない
    return {
      ...base,
      photoCount: credentials ? 0 : null,
      stats: toReviewStats([]),
      excerpts: [],
    };
  }

  const supabase = createPublicClient();
  const [photoCounts, statRows, excerpts] = await Promise.all([
    loadPhotoCounts(supabase, reviewed),
    loadStatRows(supabase, reviewed),
    listReviewExcerpts({
      eventIds: [eventId],
      excludeSpoilers: true,
      limit: EXCERPT_REVIEWS_LIMIT,
      withCount: false,
    }).then(
      page => page?.reviews ?? [],
      error => {
        Sentry.captureException(error, { tags: { query: 'event_review_excerpts' } });
        return [];
      }
    ),
  ]);

  return {
    ...base,
    photoCount: photoCounts ? [...photoCounts.values()].reduce((sum, n) => sum + n, 0) : null,
    // 開催ごとの行をそのまま渡す (同じ値の件数は toReviewStats が足す)
    stats: toReviewStats(statRows),
    excerpts,
  };
}
