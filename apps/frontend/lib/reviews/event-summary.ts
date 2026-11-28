import * as Sentry from '@sentry/nextjs';
import { z } from 'zod';

import type { CardRating } from '@/lib/reviews/card-rating';
import { loadPhotoCounts } from '@/lib/reviews/card-rating';
import {
  EXCERPT_REVIEWS_LIMIT,
  listReviewExcerpts,
  type ReviewExcerpt,
} from '@/lib/reviews/excerpts';
import {
  averageRating,
  parseStatRows,
  reportStatsFailure,
  StatRowSchema,
  toReviewStats,
  type ReviewStats,
} from '@/lib/reviews/stats';
import { createPublicClient, hasPublicSupabaseCredentials } from '@/lib/supabase/public';

/**
 * 企画のページの口コミ (Figma 5 「企画全体のサマリ」「行った人のデータ」「口コミの抜粋」、one-more-time #173)。
 * 全会場の口コミをまとめる。数えるのはページに出ている (確認済みの) 開催の口コミだけ。
 */
export type EventReviewSummary = {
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
  ratingSum: number;
  ratingCount: number;
  rating?: CardRating;
};

const EventStatRowSchema = StatRowSchema.extend({ occurrence_id: z.number().int() });

/** 開催ごとの集計の行を、全会場の合計にする (同じ次元・同じ値の件数を足す) */
export function mergeStatRows(
  rows: { dimension: string; value: string; count: number }[]
): { dimension: string; value: string; count: number }[] {
  const merged = new Map<string, { dimension: string; value: string; count: number }>();
  for (const row of rows) {
    const key = `${row.dimension}\u0000${row.value}`;
    const current = merged.get(key);
    merged.set(key, { ...row, count: (current?.count ?? 0) + row.count });
  }
  return [...merged.values()];
}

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
  const ratingSum = occurrences.reduce((sum, occurrence) => sum + occurrence.ratingSum, 0);
  const ratingCount = occurrences.reduce((sum, occurrence) => sum + occurrence.ratingCount, 0);
  const base = {
    ratingAverage: averageRating(ratingSum, ratingCount),
    ratingCount,
    ratingRange: ratingRangeOf(occurrences),
  };
  const reviewed = occurrences.filter(occurrence => occurrence.ratingCount > 0).map(o => o.id);
  if (!hasPublicSupabaseCredentials()) {
    // 読めない環境 (資格情報の無いビルド)。写真の枚数は「読めなかった」として出さない
    return { ...base, photoCount: null, stats: toReviewStats([]), excerpts: [] };
  }
  if (reviewed.length === 0) {
    return { ...base, photoCount: 0, stats: toReviewStats([]), excerpts: [] };
  }

  const supabase = createPublicClient();
  const [photoCounts, statRows, excerpts] = await Promise.all([
    loadPhotoCounts(supabase, reviewed),
    supabase
      .from('occurrence_review_stats')
      .select('occurrence_id, dimension, value, count')
      .in('occurrence_id', reviewed)
      .then(result =>
        result.error
          ? reportStatsFailure(result.error)
          : parseStatRows(result.data ?? [], EventStatRowSchema)
      ),
    listReviewExcerpts({
      eventIds: [eventId],
      excludeSpoilers: true,
      limit: EXCERPT_REVIEWS_LIMIT,
    }).catch(error => {
      Sentry.captureException(error, { tags: { query: 'event_review_excerpts' } });
      return { reviews: [], total: 0 };
    }),
  ]);

  return {
    ...base,
    photoCount: photoCounts ? [...photoCounts.values()].reduce((sum, n) => sum + n, 0) : null,
    stats: toReviewStats(mergeStatRows(statRows)),
    excerpts: excerpts.reviews,
  };
}
