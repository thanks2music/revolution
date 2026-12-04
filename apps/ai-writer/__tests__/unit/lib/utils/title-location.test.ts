import { describe, expect, it } from '@jest/globals';

import { deriveTitleLocation, titleHasLocation } from '@/lib/utils/title-location';

type Store = Parameters<typeof deriveTitleLocation>[0];

function store(over: Partial<Store>): Store {
  return { 会場数: 1, ブランド一覧: [], 見出し形式: 'venue', 代表店舗名: '', 都市表記タイトル用: '東京', ...over };
}

describe('deriveTitleLocation', () => {
  it('会場が 1 つなら、ブランド名と店舗名の間の空白を詰めた会場名を「種別 in」の後ろに置き、都市を予備にする', () => {
    expect(deriveTitleLocation(store({ 代表店舗名: 'カフェ甲 池袋館', ブランド一覧: ['カフェ甲'] }), 'カフェ')).toEqual({
      primary: 'カフェ in カフェ甲池袋館',
      fallback: 'カフェ in 東京',
    });
  });

  it('英字で終わるブランド名の後ろと、ブランド名の中の空白は詰めない', () => {
    expect(deriveTitleLocation(store({ 代表店舗名: 'BRAND CAFE 表参道', ブランド一覧: ['BRAND CAFE'] }), 'カフェ')?.primary).toBe(
      'カフェ in BRAND CAFE 表参道',
    );
    expect(
      deriveTitleLocation(store({ 会場数: 2, 代表店舗名: 'BRAND CAFE', ブランド一覧: ['BRAND CAFE'], 都市表記タイトル用: '東京/大阪' }), 'カフェ')
        ?.primary,
    ).toBe('× BRAND CAFE');
  });

  it('ブランド辞書に無い会場名は、そのまま使う', () => {
    expect(deriveTitleLocation(store({ 代表店舗名: '会場 X ホール' }), 'カフェ')?.primary).toBe('カフェ in 会場 X ホール');
  });

  it('会場が複数でブランドが 1 つなら「× ブランド」にする', () => {
    expect(
      deriveTitleLocation(
        store({ 会場数: 2, ブランド一覧: ['カフェ甲'], 代表店舗名: 'カフェ甲', 都市表記タイトル用: '東京/大阪' }),
        'カフェ',
      ),
    ).toEqual({ primary: '× カフェ甲', fallback: 'カフェ in 東京/大阪' });
  });

  it('ブランドが複数なら、決定表がドメインで 1 つを選んでいても都市の形にする', () => {
    expect(
      deriveTitleLocation(
        store({ 会場数: 3, ブランド一覧: ['カフェ甲', 'カフェ乙'], 代表店舗名: 'カフェ甲', 都市表記タイトル用: '東京/大阪' }),
        'カフェ',
      ),
    ).toEqual({ primary: 'カフェ in 東京/大阪', fallback: null });
  });

  it('決定表が都市の形なら、都市の形にする', () => {
    expect(
      deriveTitleLocation(store({ 会場数: 2, 見出し形式: 'cities', ブランド一覧: ['カフェ甲'], 都市表記タイトル用: '東京/大阪' }), 'カフェ'),
    ).toEqual({ primary: 'カフェ in 東京/大阪', fallback: null });
  });

  it('種別の表記も、場所を表す値も無ければ null (LLM に任せる)', () => {
    expect(deriveTitleLocation(store({ 代表店舗名: 'カフェ甲 池袋館', ブランド一覧: ['カフェ甲'] }), '')).toBeNull();
    expect(deriveTitleLocation(store({ 見出し形式: 'cities', 都市表記タイトル用: '' }), 'カフェ')).toBeNull();
  });

  it('会場が 1 つで都市が無ければ、予備を持たない', () => {
    expect(deriveTitleLocation(store({ 代表店舗名: 'カフェ甲 池袋館', ブランド一覧: ['カフェ甲'], 都市表記タイトル用: '' }), 'カフェ')).toEqual({
      primary: 'カフェ in カフェ甲池袋館',
      fallback: null,
    });
  });
});

describe('titleHasLocation', () => {
  const location = { primary: '× カフェ甲', fallback: 'カフェ in 東京/大阪' };

  it('確定値か予備のどちらかを含めば true', () => {
    expect(titleHasLocation('作品 × カフェ甲 12月19日よりコラボ開催', location)).toBe(true);
    expect(titleHasLocation('作品 カフェ in 東京/大阪 12月19日より開催', location)).toBe(true);
  });

  it('どちらも含まなければ false', () => {
    expect(titleHasLocation('作品 カフェ in 東京 12月19日より開催', location)).toBe(false);
    expect(titleHasLocation('作品 カフェ in 東京 12月19日より開催', { primary: '× カフェ甲', fallback: null })).toBe(false);
  });
});
