import { describe, expect, it } from '@jest/globals';

import { countByPrefecture, filterByPrefecture } from '@/lib/area/group';
import { buildExploreHints } from '@/lib/home/explore';
import type { OngoingOccurrence } from '@/lib/home/contracts';

const occ = (
  id: number,
  region: string,
  extra: Partial<OngoingOccurrence> = {}
): OngoingOccurrence =>
  ({
    id,
    eventId: id,
    slug: `o${id}`,
    startsOn: null,
    endsOn: null,
    eventName: `企画${id}`,
    primaryCategory: { slug: 'collabo-cafe', name: 'コラボカフェ' },
    titles: [],
    venueName: `会場${id}`,
    venueRegion: region,
    rating: null,
    ...extra,
  }) as unknown as OngoingOccurrence;

/** エリアの集計とホームの探すのタイル (Layer 1) */
describe('countByPrefecture / filterByPrefecture', () => {
  const list = [
    occ(1, '大阪府 大阪市'),
    occ(2, '東京都 渋谷区'),
    occ(3, '東京都 豊島区'),
    occ(4, ''),
  ];

  it('都道府県の順に数え、地域が分からない開催は数えない', () => {
    expect(countByPrefecture(list)).toEqual([
      { prefecture: '東京都', count: 2 },
      { prefecture: '大阪府', count: 1 },
    ]);
  });

  it('その都道府県の開催だけを残す', () => {
    expect(filterByPrefecture(list, '東京都').map(o => o.id)).toEqual([2, 3]);
  });
});

describe('buildExploreHints', () => {
  it('多い順 (同数なら先に出た順) に上位 3 件と、それより多いか', () => {
    const list = [
      occ(1, '東京都 渋谷区', {
        eventName: 'A',
        venueName: 'X',
        titles: [{ slug: 't1', name: '作品1' }],
      }),
      occ(2, '大阪府 大阪市', {
        eventName: 'B',
        venueName: 'Y',
        titles: [{ slug: 't2', name: '作品2' }],
      }),
      occ(3, '東京都 豊島区', {
        eventName: 'A',
        venueName: null,
        titles: [{ slug: 't2', name: '作品2' }],
      }),
      occ(4, '愛知県 名古屋市', { eventName: 'C', venueName: 'Z' }),
      occ(5, '福岡県 福岡市', { eventName: 'D', venueName: 'W' }),
    ];
    expect(buildExploreHints(list)).toEqual({
      areas: { items: ['東京', '大阪', '愛知'], hasMore: true },
      titles: { items: ['作品2', '作品1'], hasMore: false },
      events: { items: ['A', 'B', 'C'], hasMore: true },
      venues: { items: ['X', 'Y', 'Z'], hasMore: true },
    });
  });
});
