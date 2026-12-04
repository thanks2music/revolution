import { describe, expect, it } from '@jest/globals';

import { deriveTitleLocation, titleHasLocation } from '@/lib/utils/title-location';

type Store = Parameters<typeof deriveTitleLocation>[0];

function store(over: Partial<Store>): Store {
  return { 会場数: 1, ブランド一覧: [], 見出し形式: 'venue', 代表店舗名: '', 都市表記タイトル用: '東京', ...over };
}

describe('deriveTitleLocation', () => {
  it('会場が 1 つなら、空白を詰めた会場名を「種別 in」の後ろに置き、都市を予備にする', () => {
    expect(deriveTitleLocation(store({ 代表店舗名: 'カフェA 池袋館', ブランド一覧: ['カフェA'] }), 'カフェ')).toEqual({
      primary: 'カフェ in カフェA池袋館',
      fallback: 'カフェ in 東京',
    });
  });

  it('会場が複数でブランドが 1 つなら「× ブランド」にする', () => {
    expect(
      deriveTitleLocation(
        store({ 会場数: 2, ブランド一覧: ['カフェA'], 代表店舗名: 'カフェA', 都市表記タイトル用: '東京/大阪' }),
        'カフェ',
      ),
    ).toEqual({ primary: '× カフェA', fallback: 'カフェ in 東京/大阪' });
  });

  it('ブランドが複数なら、決定表がドメインで 1 つを選んでいても都市の形にする', () => {
    expect(
      deriveTitleLocation(
        store({ 会場数: 3, ブランド一覧: ['カフェA', 'カフェB'], 代表店舗名: 'カフェA', 都市表記タイトル用: '東京/大阪' }),
        'カフェ',
      ),
    ).toEqual({ primary: 'カフェ in 東京/大阪', fallback: null });
  });

  it('決定表が都市の形なら、都市の形にする', () => {
    expect(
      deriveTitleLocation(store({ 会場数: 2, 見出し形式: 'cities', ブランド一覧: ['カフェA'], 都市表記タイトル用: '東京/大阪' }), 'カフェ'),
    ).toEqual({ primary: 'カフェ in 東京/大阪', fallback: null });
  });

  it('種別の表記も、場所を表す値も無ければ null (LLM に任せる)', () => {
    expect(deriveTitleLocation(store({ 代表店舗名: 'カフェA 池袋館' }), '')).toBeNull();
    expect(deriveTitleLocation(store({ 見出し形式: 'cities', 都市表記タイトル用: '' }), 'カフェ')).toBeNull();
  });

  it('会場が 1 つで都市が無ければ、予備を持たない', () => {
    expect(deriveTitleLocation(store({ 代表店舗名: 'カフェA 池袋館', 都市表記タイトル用: '' }), 'カフェ')).toEqual({
      primary: 'カフェ in カフェA池袋館',
      fallback: null,
    });
  });
});

describe('titleHasLocation', () => {
  const location = { primary: '× カフェA', fallback: 'カフェ in 東京/大阪' };

  it('確定値か予備のどちらかを含めば true', () => {
    expect(titleHasLocation('作品 × カフェA 12月19日よりコラボ開催', location)).toBe(true);
    expect(titleHasLocation('作品 カフェ in 東京/大阪 12月19日より開催', location)).toBe(true);
  });

  it('どちらも含まなければ false', () => {
    expect(titleHasLocation('作品 カフェ in 東京 12月19日より開催', location)).toBe(false);
    expect(titleHasLocation('作品 カフェ in 東京 12月19日より開催', { primary: '× カフェA', fallback: null })).toBe(false);
  });
});
