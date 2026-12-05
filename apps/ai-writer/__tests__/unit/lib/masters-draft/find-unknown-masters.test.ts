/**
 * findUnknownMasters (Layer 1): 記事に出た、作品と会場の一覧に無い作品・会場を見つける
 *
 * 作品・会場・ブランドは架空の fixture (実際の一覧は private repo にある)。
 */
import { describe, expect, it } from '@jest/globals';

import { normalizeAlias } from '@revolution/schemas/normalize-alias';

import {
  findUnknownMasters,
  singlePrefectureName,
  toDraftVenueName,
  type FindUnknownMastersInput,
} from '@/lib/masters-draft/find-unknown-masters';

const KNOWN_SLUGS = new Set(['known-work', 'known-alias']);

function input(overrides: Partial<FindUnknownMastersInput> = {}): FindUnknownMastersInput {
  return {
    unknownWorks: [],
    titleSlugs: ['known-work'],
    isKnownTitleSlug: (slug) => KNOWN_SLUGS.has(slug),
    occurrences: [],
    eventName: '架空作品 × 架空カフェ',
    knownVenueAliases: new Set(['テストカフェ 駅前店', 'テストカフェ駅前'].map(normalizeAlias)),
    brandSlugs: { テストカフェ: 'test-cafe', 'TEST CAFE PLUS': 'test-cafe-plus' },
    prefecture: '東京都',
    ...overrides,
  };
}

describe('findUnknownMasters (作品)', () => {
  it('辞書に無い作品が 1 つで、辞書で引けない slug も 1 つなら、その slug を作品の記事の slug にする', () => {
    const result = findUnknownMasters(input({ unknownWorks: ['新しい作品'], titleSlugs: ['known-work', 'llm-slug'] }));
    expect(result.works).toEqual([{ name: '新しい作品', articleSlug: 'llm-slug' }]);
    expect(result.unpairedSlugs).toEqual([]);
  });

  it('同じ作品名が 2 回出ても、1 つの作品として slug を結ぶ', () => {
    const result = findUnknownMasters(input({ unknownWorks: ['新しい作品', '新しい作品'], titleSlugs: ['llm-slug'] }));
    expect(result.works).toEqual([{ name: '新しい作品', articleSlug: 'llm-slug' }]);
  });

  it('辞書に無い作品が 2 つある時は slug を結ばず、結べなかった slug として返す', () => {
    const result = findUnknownMasters(
      input({ unknownWorks: ['作品イ', '作品ロ'], titleSlugs: ['llm-a', 'llm-b', 'known-alias'] }),
    );
    expect(result.works).toEqual([
      { name: '作品イ', articleSlug: null },
      { name: '作品ロ', articleSlug: null },
    ]);
    expect(result.unpairedSlugs).toEqual(['llm-a', 'llm-b']);
  });

  it('辞書に無い作品が無ければ、作品は空', () => {
    expect(findUnknownMasters(input()).works).toEqual([]);
  });
});

describe('findUnknownMasters (会場)', () => {
  it('取り込みと同じ正規化で一覧に当たる会場は除き、当たらない会場を返す', () => {
    const result = findUnknownMasters(
      input({
        occurrences: [
          { venue_label: 'テストカフェ　駅前店' }, // 全角空白でも正規化で当たる
          { venue_label: 'テストカフェ 港店' },
        ],
      }),
    );
    expect(result.venues).toEqual([
      { label: 'テストカフェ 港店', name: 'テストカフェ 港店', brand: { kind: 'known', name: 'テストカフェ', slug: 'test-cafe' }, location: '港店', prefecture: '東京都' },
    ]);
  });

  it('取り込みが会場として扱わない label (空・企画名と同じ・「、」で連結) は見ない', () => {
    const result = findUnknownMasters(
      input({
        occurrences: [
          { venue_label: null },
          { venue_label: '  ' },
          { venue_label: '架空作品 × 架空カフェ' },
          { venue_label: 'A店、B店' },
        ],
      }),
    );
    expect(result.venues).toEqual([]);
  });

  it('同じ会場は 1 つにまとめる (正規化で同じなら同じ会場)', () => {
    const result = findUnknownMasters(
      input({ occurrences: [{ venue_label: 'テストカフェ 港店' }, { venue_label: 'テストカフェ港店' }] }),
    );
    expect(result.venues).toHaveLength(1);
  });

  it('brand-slugs に無いブランドは、最後の空白で分ける (名前は NFKC で半角に)', () => {
    const result = findUnknownMasters(input({ occurrences: [{ venue_label: 'ＮＥＷ ＢＲＡＮＤ　CAFE 海浜店' }] }));
    expect(result.venues).toEqual([
      { label: 'ＮＥＷ ＢＲＡＮＤ　CAFE 海浜店', name: 'NEW BRAND CAFE 海浜店', brand: { kind: 'new', name: 'NEW BRAND CAFE' }, location: '海浜店', prefecture: '東京都' },
    ]);
  });

  it('空白が無くブランドに当たらない名前は、ブランドを決めない', () => {
    const result = findUnknownMasters(input({ occurrences: [{ venue_label: '架空ホール' }] }));
    expect(result.venues[0]).toMatchObject({ name: '架空ホール', brand: { kind: 'none' }, location: null });
  });

  it('brand-slugs は最長一致で引く', () => {
    const result = findUnknownMasters(input({ occurrences: [{ venue_label: 'TEST CAFE PLUS 空港店' }] }));
    expect(result.venues[0]?.brand).toEqual({ kind: 'known', name: 'TEST CAFE PLUS', slug: 'test-cafe-plus' });
  });
});

describe('toDraftVenueName', () => {
  it('全角英数と全角空白を半角にし、空白の並びを 1 つにする', () => {
    expect(toDraftVenueName('  ＡＢＣ　 カフェ  ２号店 ')).toBe('ABC カフェ 2号店');
  });
});

describe('singlePrefectureName', () => {
  const PREFECTURES = { 東京都: 'tokyo', 東京: 'tokyo', 大阪府: 'osaka' };

  it('slug が 1 つに決まれば、その slug の最初のキー (正式名) を返す', () => {
    expect(singlePrefectureName(['tokyo', 'tokyo'], PREFECTURES)).toBe('東京都');
  });

  it('0 個・複数・辞書に無い slug なら null', () => {
    expect(singlePrefectureName([], PREFECTURES)).toBeNull();
    expect(singlePrefectureName(['tokyo', 'osaka'], PREFECTURES)).toBeNull();
    expect(singlePrefectureName(['kyoto'], PREFECTURES)).toBeNull();
  });
});
