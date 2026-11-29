import { prefectureOfRegion, shortPrefectureName } from '@/lib/area/prefectures';
import type { OngoingOccurrence } from '@/lib/home/contracts';

/** タイルの小さい文字。`hasMore` は、出す件数より多い時に「…」を付けるため */
export type ExploreHint = { items: string[]; hasMore: boolean };

export type ExploreHints = {
  areas: ExploreHint;
  titles: ExploreHint;
  events: ExploreHint;
  venues: ExploreHint;
};

/** 多い順 (同数なら先に出た順) に上位 `limit` 件。それより多いかも返す */
function topByCount(values: string[], limit: number): ExploreHint {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value]) => value);
  return { items: sorted.slice(0, limit), hasMore: sorted.length > limit };
}

/**
 * ホームの「探す」のタイルの小さい文字 (Figma v5 の「東京 / 大阪 / 愛知 …」など) を、開催中のデータから作る (Layer 1)。
 * 固定の文言にすると、開催の無い所を出してしまうため
 */
export function buildExploreHints(ongoing: OngoingOccurrence[], limit = 3): ExploreHints {
  return {
    areas: topByCount(
      ongoing.flatMap(o => {
        const prefecture = prefectureOfRegion(o.venueRegion);
        return prefecture ? [shortPrefectureName(prefecture)] : [];
      }),
      limit
    ),
    titles: topByCount(
      ongoing.flatMap(o => o.titles.map(t => t.name)),
      limit
    ),
    events: topByCount(
      ongoing.map(o => o.eventName),
      limit
    ),
    venues: topByCount(
      ongoing.flatMap(o => (o.venueName ? [o.venueName] : [])),
      limit
    ),
  };
}
