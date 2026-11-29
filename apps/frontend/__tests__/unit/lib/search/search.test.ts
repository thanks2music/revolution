import { describe, expect, it } from '@jest/globals';

import type { SearchState } from '@/lib/search/params';
import {
  SEARCH_PAGE_SIZE,
  facetNames,
  pageOf,
  searchSite,
  type SearchIndex,
  type SearchOccurrence,
} from '@/lib/search/search';

const CAFE = { slug: 'collabo-cafe', name: 'コラボカフェ' };
const POPUP = { slug: 'popup-store', name: 'ポップアップストア' };
const JUJUTSU = { slug: 'jujutsu-kaisen', name: '呪術廻戦' };
const HEROACA = { slug: 'boku-no-hero-academia', name: '僕のヒーローアカデミア' };
const SPY = { slug: 'spy-family', name: 'SPY×FAMILY' };

function occ(id: number, patch: Partial<SearchOccurrence>): SearchOccurrence {
  return {
    id,
    eventId: id,
    slug: `o${id}`,
    status: 'ongoing',
    startsOn: '2026-11-01',
    endsOn: '2026-12-31',
    ratingSum: 0,
    ratingCount: 0,
    eventName: `企画 ${id}`,
    primaryCategory: CAFE,
    titles: [],
    venueSlug: `v${id}`,
    venueName: `会場 ${id}`,
    prefecture: '東京都',
    city: '渋谷区',
    ...patch,
  };
}

const OCCURRENCES: SearchOccurrence[] = [
    occ(1, {
      eventId: 10,
      eventName: '呪術廻戦 × OH MY CAFE',
      titles: [JUJUTSU],
      venueSlug: 'shibuya-parco',
      venueName: '渋谷パルコ',
      endsOn: '2026-12-10',
      ratingSum: 9,
      ratingCount: 2,
    }),
    occ(2, {
      eventId: 10,
      eventName: '呪術廻戦 × OH MY CAFE',
      titles: [JUJUTSU],
      venueSlug: 'umeda',
      venueName: '梅田ロフト',
      prefecture: '大阪府',
      city: '大阪市',
      endsOn: '2026-12-05',
    }),
    occ(3, {
      eventId: 11,
      eventName: '呪術廻戦 原画展',
      primaryCategory: { slug: 'exhibition', name: '展示' },
      titles: [JUJUTSU],
      status: 'ended',
      endsOn: '2026-06-01',
      ratingSum: 25,
      ratingCount: 5,
    }),
    occ(4, {
      eventId: 12,
      eventName: 'ヒロアカ POP UP',
      primaryCategory: POPUP,
      titles: [HEROACA],
      venueSlug: 'ikebukuro-parco',
      venueName: '池袋パルコ',
      city: '豊島区',
      status: 'scheduled',
      startsOn: '2027-01-10',
      endsOn: '2027-02-01',
    }),
    occ(5, {
      eventId: 13,
      eventName: 'SPY×FAMILY カフェ',
      titles: [SPY],
      status: 'ended',
      endsOn: '2026-09-01',
      ratingSum: 8,
      ratingCount: 2,
    }),
];

const INDEX: SearchIndex = {
  occurrences: OCCURRENCES,
  titleAliases: { [HEROACA.slug]: ['ヒロアカ', 'boku-no-hero-academia'] },
  venueAliases: { 'shibuya-parco': ['渋谷PARCO'] },
  names: facetNames(OCCURRENCES),
};

const BASE: SearchState = {
  q: '',
  status: [],
  pref: [],
  type: [],
  title: [],
  sort: 'ending',
  page: 1,
};

const ids = (list: { id: number }[]) => list.map(item => item.id);

/** 検索の本体 (Layer 1) */
describe('searchSite', () => {
  describe('開催', () => {
    it('語が空なら全件を、終了間近順で返す', () => {
      const result = searchSite(INDEX, BASE);
      // 開催中 (終了日の近い順) → 開催予定 → 終了 (終了日の新しい順)
      expect(ids(result.occurrences)).toEqual([2, 1, 4, 5, 3]);
    });

    it('語はすべて、どれかの欄に当たる (AND)', () => {
      expect(ids(searchSite(INDEX, { ...BASE, q: '呪術廻戦 大阪' }).occurrences)).toEqual([2]);
      // 種別名・地域にも当たる
      expect(ids(searchSite(INDEX, { ...BASE, q: 'コラボカフェ 渋谷' }).occurrences)).toEqual([1, 5]);
    });

    it('作品の別名と会場の別名にも当たる', () => {
      expect(ids(searchSite(INDEX, { ...BASE, q: 'ひろあか' }).occurrences)).toEqual([4]);
      expect(ids(searchSite(INDEX, { ...BASE, q: '渋谷parco' }).occurrences)).toEqual([1]);
    });

    it('表記のゆれを吸収する', () => {
      expect(ids(searchSite(INDEX, { ...BASE, q: 'ｏｈ　ｍｙ' }).occurrences)).toEqual([2, 1]);
      expect(ids(searchSite(INDEX, { ...BASE, q: 'spy family' }).occurrences)).toEqual([5]);
    });

    it('欄をまたいでは当たらない', () => {
      // 「呪術廻戦」の企画名の末尾と、会場名の頭をつないだ語
      expect(searchSite(INDEX, { ...BASE, q: 'cafe渋谷' }).occurrences).toEqual([]);
    });
  });

  describe('絞り込み', () => {
    it('同じ軸の中は OR、軸どうしは AND', () => {
      const result = searchSite(INDEX, { ...BASE, status: ['ongoing', 'ended'], pref: ['tokyo'] });
      expect(ids(result.occurrences)).toEqual([1, 5, 3]);
    });

    it('作品と種別で絞る', () => {
      expect(ids(searchSite(INDEX, { ...BASE, title: [JUJUTSU.slug], type: ['exhibition'] }).occurrences)).toEqual([3]);
    });

    it('件数は、語と他の軸で絞った後の数。自分の軸の選択肢は消えない', () => {
      const result = searchSite(INDEX, { ...BASE, q: '呪術廻戦', status: ['ongoing'] });
      expect(result.facets.status).toEqual([
        { value: 'ongoing', label: '開催中', count: 2, selected: true },
        { value: 'ended', label: '終了', count: 1, selected: false },
      ]);
      // 件数が同じ時は JIS の順 (東京都 → 大阪府)
      expect(result.facets.pref).toEqual([
        { value: 'tokyo', label: '東京都', count: 1, selected: false },
        { value: 'osaka', label: '大阪府', count: 1, selected: false },
      ]);
    });

    it('選んだ値は件数が 0 でも残し、外せるようにする', () => {
      const result = searchSite(INDEX, { ...BASE, pref: ['hokkaido'] });
      expect(result.occurrences).toEqual([]);
      expect(result.facets.pref.find(option => option.value === 'hokkaido')).toEqual({
        value: 'hokkaido',
        label: '北海道',
        count: 0,
        selected: true,
      });
      expect(result.activeFilters).toEqual([{ key: 'pref', value: 'hokkaido', label: '北海道' }]);
    });

    it('語だけで当たった開催を、絞り込みと別に、今の並び替えの順で持つ', () => {
      const result = searchSite(INDEX, { ...BASE, q: '呪術廻戦', pref: ['hokkaido'] });
      expect(result.occurrences).toEqual([]);
      expect(result.matchedIds).toEqual([2, 1, 3]);
    });

    it('語で当たった開催に無い作品を選んでいても、名前で出す', () => {
      const result = searchSite(INDEX, { ...BASE, q: '呪術廻戦', title: [HEROACA.slug] });
      expect(result.activeFilters).toEqual([{ key: 'title', value: HEROACA.slug, label: HEROACA.name }]);
    });
  });

  describe('並び替え', () => {
    it('評価が高い順。口コミの無い開催は最後で、その中は終了間近順', () => {
      expect(ids(searchSite(INDEX, { ...BASE, sort: 'rating' }).occurrences)).toEqual([3, 1, 5, 2, 4]);
    });

    it('口コミが多い順。同じ件数は終了間近順', () => {
      expect(ids(searchSite(INDEX, { ...BASE, sort: 'reviews' }).occurrences)).toEqual([3, 1, 5, 2, 4]);
    });
  });

  describe('上の節 (作品・企画・会場)', () => {
    it('語が空なら出さない', () => {
      const result = searchSite(INDEX, BASE);
      expect(result.exactTitle).toBeNull();
      expect([result.titles, result.events, result.venues]).toEqual([[], [], []]);
    });

    it('節の件数は、上限で切る前の数', () => {
      const result = searchSite(INDEX, { ...BASE, q: 'パルコ' });
      expect(result.sectionTotals).toEqual({ titles: 0, events: 0, venues: 2 });
    });

    it('作品の名前にちょうど一致したら大きいカード', () => {
      const result = searchSite(INDEX, { ...BASE, q: '呪術廻戦' });
      expect(result.exactTitle).toEqual({ ...JUJUTSU, occurrenceCount: 3, reviewCount: 7 });
      expect(result.titles).toEqual([]);
      expect(result.events.map(event => [event.name, event.venueCount])).toEqual([
        ['呪術廻戦 × OH MY CAFE', 2],
        ['呪術廻戦 原画展', 1],
      ]);
    });

    it('別名にちょうど一致しても大きいカード', () => {
      expect(searchSite(INDEX, { ...BASE, q: 'ヒロアカ' }).exactTitle?.slug).toBe(HEROACA.slug);
    });

    it('部分一致なら小さいカード', () => {
      const result = searchSite(INDEX, { ...BASE, q: '呪術' });
      expect(result.exactTitle).toBeNull();
      expect(result.titles.map(title => title.slug)).toEqual([JUJUTSU.slug]);
    });

    it('語のどれかが名前に当たれば出す。地域と種別には当てない', () => {
      const result = searchSite(INDEX, { ...BASE, q: '呪術廻戦 大阪' });
      expect(result.exactTitle?.slug).toBe(JUJUTSU.slug);
      // 「大阪」は会場の名前に無いので会場の節は空 (地域では当てない)
      expect(result.venues).toEqual([]);
      expect(searchSite(INDEX, { ...BASE, q: 'コラボカフェ' }).events).toEqual([]);
    });

    it('会場は名前と別名に当たる', () => {
      const result = searchSite(INDEX, { ...BASE, q: 'パルコ' });
      expect(result.venues.map(venue => venue.slug).sort()).toEqual(['ikebukuro-parco', 'shibuya-parco']);
      expect(searchSite(INDEX, { ...BASE, q: 'parco' }).venues.map(venue => venue.slug)).toEqual([
        'shibuya-parco',
      ]);
    });

    it('絞り込みは上の節に掛けない', () => {
      const result = searchSite(INDEX, { ...BASE, q: '呪術廻戦', pref: ['hokkaido'] });
      expect(result.exactTitle?.slug).toBe(JUJUTSU.slug);
      expect(result.events).toHaveLength(2);
    });
  });
});

describe('pageOf', () => {
  const many = Array.from({ length: SEARCH_PAGE_SIZE + 3 }, (_, i) => occ(i + 1, {}));

  it('1 ページの件数で切る', () => {
    expect(pageOf(many, 1)?.items).toHaveLength(SEARCH_PAGE_SIZE);
    expect(pageOf(many, 2)).toEqual({ items: many.slice(SEARCH_PAGE_SIZE), totalPages: 2 });
  });

  it('範囲の外は null。0 件でも 1 ページ目はある', () => {
    expect(pageOf(many, 3)).toBeNull();
    expect(pageOf([], 1)).toEqual({ items: [], totalPages: 1 });
  });
});
