import * as Sentry from '@sentry/nextjs';
import { z } from 'zod';

import type { createPublicClient } from '@/lib/supabase/public';

import {
  REVIEW_ATTENDANCES,
  REVIEW_FOOD_COST_BANDS,
  REVIEW_GOODS_COST_BANDS,
} from '@revolution/schemas/review';

/**
 * 開催の口コミの集計 (Figma #3 の星の分布 `6:121` と「行った人のデータ」`83:99`、one-more-time #165)。
 * DB の集計のビュー (`occurrence_review_stats`、公開中の口コミだけ) の行を、画面の形にする。
 */
/** 集計のビューの 1 行 */
export const StatRowSchema = z.object({
  dimension: z.string(),
  value: z.string(),
  count: z.number().int(),
});
type StatRow = z.infer<typeof StatRowSchema>;

const RATING_ORDER = ['5', '4', '3', '2', '1'] as const;

export type StatBar<T extends string> = { value: T; count: number };

export type ReviewStats = {
  /** 星 5 → 1 の順 */
  rating: StatBar<(typeof RATING_ORDER)[number]>[];
  attendance: StatBar<(typeof REVIEW_ATTENDANCES)[number]>[];
  foodCostBand: StatBar<(typeof REVIEW_FOOD_COST_BANDS)[number]>[];
  goodsCostBand: StatBar<(typeof REVIEW_GOODS_COST_BANDS)[number]>[];
};

/**
 * 費用のグラフは、項目ごとに回答がこの件数そろうまで出さない (仕様 #156 のストーリー 35 の表示の決まり)。
 * 集計を出すかどうかの決まりで、データを隠すものではない (各口コミのカードには費用の帯が出る)
 */
export const COST_MIN_ANSWERS = 3;

function bars<T extends string>(
  rows: StatRow[],
  dimension: string,
  order: readonly T[]
): StatBar<T>[] {
  // 同じ値の行は足す (開催をまたいだ行をそのまま渡せる。#5 の全会場の合算、one-more-time #173)
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.dimension === dimension)
      counts.set(row.value, (counts.get(row.value) ?? 0) + row.count);
  }
  // 値は定義の順に、0 件も含めて並べる (知らない値は捨てる)
  return order.map(value => ({ value, count: counts.get(value) ?? 0 }));
}

export function toReviewStats(rows: StatRow[]): ReviewStats {
  return {
    rating: bars(rows, 'rating', RATING_ORDER),
    attendance: bars(rows, 'attendance', REVIEW_ATTENDANCES),
    foodCostBand: bars(rows, 'food_cost_band', REVIEW_FOOD_COST_BANDS),
    goodsCostBand: bars(rows, 'goods_cost_band', REVIEW_GOODS_COST_BANDS),
  };
}

export function totalOf(items: { count: number }[]): number {
  return items.reduce((sum, item) => sum + item.count, 0);
}

/** いちばん多い値 (同数なら定義の順で先の物)。回答が無ければ null */
export function mostCommon<T extends string>(items: StatBar<T>[]): T | null {
  let best: StatBar<T> | null = null;
  for (const item of items) if (item.count > 0 && (!best || item.count > best.count)) best = item;
  return best?.value ?? null;
}

/** 棒の長さ (0〜100 の割合)。いちばん多い値を 100 にする */
export function barPercent(count: number, items: { count: number }[]): number {
  const max = Math.max(0, ...items.map(item => item.count));
  return max === 0 ? 0 : Math.round((count / max) * 100);
}

export type TopAttendance = {
  value: (typeof REVIEW_ATTENDANCES)[number];
  /** いちばん多い答えの人数 */
  count: number;
  /** 入り方に答えた人数 */
  total: number;
  /** 答えた人のうち、いちばん多い答えの割合 (0〜100) */
  percent: number;
};

/**
 * 開催の入り方のうち、いちばん多い答え (会場のページ、Figma 6「この会場に行った人の入り方」、one-more-time #173)。
 * 入り方は開催ごとに違うので、会場をまたいでまとめず、開催ごとに出す。同数は定義の順で先の物。答えが無ければ null
 */
export function topAttendance(rows: StatRow[]): TopAttendance | null {
  const attendance = toReviewStats(rows).attendance;
  const value = mostCommon(attendance);
  if (value === null) return null;
  const count = attendance.find(bar => bar.value === value)?.count ?? 0;
  const total = totalOf(attendance);
  return { value, count, total, percent: Math.round((count / total) * 100) };
}

/** 星の平均 (小数 1 桁に丸める)。0 件なら null */
export function averageRating(sum: number, count: number): number | null {
  return count > 0 ? Math.round((sum / count) * 10) / 10 : null;
}

/** 集計のビューが読めなかった時。Sentry に送り、欄を出さない (空の行) */
export function reportStatsFailure(error: { message: string }): [] {
  Sentry.captureException(new Error(`failed to load review stats: ${error.message}`), {
    tags: { query: 'occurrence_review_stats' },
  });
  return [];
}

/**
 * 集計の行を読む。形の合わない行があっても欄ごと落とさず、読めた行だけで出す (読めない行は Sentry へ)。
 * 開催をまたいで読む時は、`occurrence_id` を足したスキーマを渡す
 */
export function parseStatRows<T extends z.ZodType>(rows: unknown[], schema: T): z.infer<T>[] {
  const parsed = rows.map(row => schema.safeParse(row));
  const failed = parsed.filter(result => !result.success);
  if (failed.length > 0) {
    Sentry.captureException(failed[0].error, { tags: { query: 'occurrence_review_stats' } });
  }
  return parsed.flatMap(result => (result.success ? [result.data as z.infer<T>] : []));
}

/** 集計の列 (星の合計と件数) を持つ物の、まとめた平均 (企画の全会場・作品の全企画) */
export function averageOf(items: { ratingSum: number; ratingCount: number }[]): number | null {
  return averageRating(
    items.reduce((sum, item) => sum + item.ratingSum, 0),
    items.reduce((sum, item) => sum + item.ratingCount, 0)
  );
}

const OccurrenceStatRowSchema = StatRowSchema.extend({ occurrence_id: z.number().int() });
export type OccurrenceStatRow = z.infer<typeof OccurrenceStatRowSchema>;

/**
 * 複数の開催の集計の行を 1 回で読む (#5 の全会場の合算、#6 の会場の入り方)。dimension を渡すとその次元だけ。
 * 読めなければ Sentry に送り、空の行を返す (欄を出さない)
 */
export async function loadStatRows(
  supabase: ReturnType<typeof createPublicClient>,
  occurrenceIds: number[],
  dimension?: string
): Promise<OccurrenceStatRow[]> {
  if (occurrenceIds.length === 0) return [];
  let query = supabase
    .from('occurrence_review_stats')
    .select('occurrence_id, dimension, value, count')
    .in('occurrence_id', occurrenceIds);
  if (dimension) query = query.eq('dimension', dimension);
  const result = await query;
  return result.error
    ? reportStatsFailure(result.error)
    : parseStatRows(result.data ?? [], OccurrenceStatRowSchema);
}
