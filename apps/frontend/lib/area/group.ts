import { PREFECTURES, prefectureOfRegion } from '@/lib/area/prefectures';
import type { OngoingOccurrence } from '@/lib/home/contracts';

/** 開催中の開催を会場の都道府県で数える。並びは JIS の都道府県の順、0 件の県は出さない (Layer 1) */
export function countByPrefecture(
  ongoing: OngoingOccurrence[]
): { prefecture: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const o of ongoing) {
    const prefecture = prefectureOfRegion(o.venueRegion);
    if (prefecture) counts.set(prefecture, (counts.get(prefecture) ?? 0) + 1);
  }
  return PREFECTURES.flatMap(([name]) => {
    const count = counts.get(name);
    return count ? [{ prefecture: name, count }] : [];
  });
}

/** その都道府県の会場の開催だけを残す (Layer 1) */
export function filterByPrefecture(
  ongoing: OngoingOccurrence[],
  prefecture: string
): OngoingOccurrence[] {
  return ongoing.filter(o => prefectureOfRegion(o.venueRegion) === prefecture);
}
