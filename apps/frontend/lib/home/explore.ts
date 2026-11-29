import { prefectureOfRegion, shortPrefectureName } from '@/lib/area/prefectures';
import type { OngoingOccurrence } from '@/lib/home/contracts';

export type ExploreHints = {
  areas: string[];
  titles: string[];
  events: string[];
  venues: string[];
};

/** 多い順 (同数なら先に出た順) に上位 `limit` 件 */
function topByCount(values: string[], limit: number): string[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([value]) => value);
}

/**
 * 各リストは最大 `limit + 1` 件を返す。`limit` 件を超えていれば、表示側は先頭 `limit` 件の後に「…」を付ける
 * (続きが無いのに「…」を出すと、他にもあるように見えるため)。
 *
 * ホームの「探す」のタイルの小さい文字 (Figma v5 の「東京 / 大阪 / 愛知 …」など) を、開催中のデータから作る (Layer 1)。
 * 固定の文言にすると、開催の無い所を出してしまうため
 */
export function buildExploreHints(ongoing: OngoingOccurrence[], limit = 3): ExploreHints {
  const take = limit + 1;
  return {
    areas: topByCount(
      ongoing.flatMap(o => {
        const prefecture = prefectureOfRegion(o.venueRegion);
        return prefecture ? [shortPrefectureName(prefecture)] : [];
      }),
      take
    ),
    titles: topByCount(
      ongoing.flatMap(o => o.titles.map(t => t.name)),
      take
    ),
    events: topByCount(
      ongoing.map(o => o.eventName),
      take
    ),
    venues: topByCount(
      ongoing.flatMap(o => (o.venueName ? [o.venueName] : [])),
      take
    ),
  };
}
