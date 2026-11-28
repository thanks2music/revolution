import * as Sentry from '@sentry/nextjs';
import type { OccurrenceStatus } from '@revolution/schemas/occurrence';
import { reviewSectionMode } from '@revolution/reviews/eligibility';
import { z } from 'zod';

import { averageRating } from '@/lib/reviews/queries';
import type { createPublicClient } from '@/lib/supabase/public';

/**
 * カードの評価の欄 (要件 §12、one-more-time #173)。
 * - none: 欄を出さない (開催前・日程未発表・中止)
 * - empty: 「口コミ 0件」(星は出さない)
 * - rated: ★平均 (件数)。終わった開催は写真の枚数も (ネタバレと非公開の写真は数えない)
 */
export type CardRating =
  | { kind: 'none' }
  | { kind: 'empty' }
  | { kind: 'rated'; average: number; count: number; photoCount: number | null };

export function cardRating(input: {
  status: OccurrenceStatus;
  ratingSum: number;
  ratingCount: number;
  /** 写真の枚数 (`occurrence_photo_counts`)。読めなかった時は null */
  photoCount: number | null;
}): CardRating {
  if (reviewSectionMode(input.status) !== 'full') return { kind: 'none' };
  const average = averageRating(input.ratingSum, input.ratingCount);
  if (average === null) return { kind: 'empty' };
  return {
    kind: 'rated',
    average,
    count: input.ratingCount,
    photoCount: input.status === 'ended' ? (input.photoCount ?? null) : null,
  };
}

const PhotoCountRowSchema = z.object({
  occurrence_id: z.number().int(),
  photo_count: z.number().int().nonnegative(),
});

/**
 * 開催ごとの写真の枚数 (公開中・ネタバレでない・非公開でない写真)。写真の無い開催は 0。
 * 写真の枚数を出すのは終わった開催だけなので、呼び出し側は終わった開催の id だけを渡す。
 * 読めなくても、カードは写真の枚数なしで出す (null を返し、Sentry に送る)
 */
export async function loadPhotoCounts(
  supabase: ReturnType<typeof createPublicClient>,
  occurrenceIds: number[]
): Promise<Map<number, number> | null> {
  if (occurrenceIds.length === 0) return new Map();
  const result = await supabase
    .from('occurrence_photo_counts')
    .select('occurrence_id, photo_count')
    .in('occurrence_id', occurrenceIds);
  const parsed = result.error ? null : z.array(PhotoCountRowSchema).safeParse(result.data ?? []);
  if (!parsed?.success) {
    Sentry.captureException(
      result.error
        ? new Error(`failed to load photo counts: ${result.error.message}`)
        : parsed?.error,
      { tags: { query: 'occurrence_photo_counts' } }
    );
    return null;
  }
  const counts = new Map(occurrenceIds.map(id => [id, 0]));
  for (const row of parsed.data) counts.set(row.occurrence_id, row.photo_count);
  return counts;
}

type RatedRow = { id: number; status: OccurrenceStatus; ratingSum: number; ratingCount: number };

/**
 * 開催の一覧に、カードの評価の欄を付ける。写真の枚数は、終わった開催の分だけを 1 回で読む
 */
export async function withCardRatings<T extends RatedRow>(
  supabase: ReturnType<typeof createPublicClient>,
  rows: T[]
): Promise<(T & { rating: CardRating })[]> {
  const ended = rows.filter(row => row.status === 'ended' && row.ratingCount > 0);
  const photoCounts = await loadPhotoCounts(
    supabase,
    ended.map(row => row.id)
  );
  return rows.map(row => ({
    ...row,
    rating: cardRating({ ...row, photoCount: photoCounts?.get(row.id) ?? null }),
  }));
}
