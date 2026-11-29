import { describe, expect, it } from '@jest/globals';

import {
  hasFacetFilters,
  parseSearchParams,
  searchHref,
  toggled,
  type SearchState,
} from '@/lib/search/params';

const EMPTY: SearchState = {
  q: '',
  status: [],
  pref: [],
  type: [],
  title: [],
  sort: 'ending',
  page: 1,
};

/** `/search` の URL の読み書き (Layer 1) */
describe('parseSearchParams', () => {
  it('何も無ければ既定の状態', () => {
    expect(parseSearchParams(undefined)).toEqual(EMPTY);
    expect(parseSearchParams({})).toEqual(EMPTY);
  });

  it('繰り返したキーを複数の値として読む', () => {
    const state = parseSearchParams({ status: ['ended', 'ongoing'], pref: ['tokyo', 'osaka'] });
    // 状態は表示の順 (開催中 → … → 終了) に揃える
    expect(state?.status).toEqual(['ongoing', 'ended']);
    expect(state?.pref).toEqual(['tokyo', 'osaka']);
  });

  it('知らない値は落とす', () => {
    const state = parseSearchParams({
      status: ['ongoing', 'bogus'],
      pref: ['tokyo', 'atlantis'],
      type: ['collabo-cafe', 'Bad Slug'],
      title: ['jujutsu-kaisen', '../x'],
      sort: 'random',
    });
    expect(state).toMatchObject({
      status: ['ongoing'],
      pref: ['tokyo'],
      type: ['collabo-cafe'],
      title: ['jujutsu-kaisen'],
      sort: 'ending',
    });
  });

  it('語は前後の空白を除いて残す', () => {
    expect(parseSearchParams({ q: '  呪術廻戦　' })?.q).toBe('呪術廻戦');
    expect(parseSearchParams({ q: ['呪術廻戦', '大阪'] })?.q).toBe('呪術廻戦');
  });

  it('ページが正の整数でなければ null', () => {
    expect(parseSearchParams({ page: '0' })).toBeNull();
    expect(parseSearchParams({ page: '1.0' })).toBeNull();
    expect(parseSearchParams({ page: '2' })?.page).toBe(2);
  });
});

describe('searchHref', () => {
  it('既定の値は書かない', () => {
    expect(searchHref(EMPTY)).toBe('/search');
  });

  it('語・絞り込み・並び替え・ページを書く', () => {
    const state: SearchState = {
      ...EMPTY,
      q: '呪術廻戦',
      status: ['ongoing'],
      pref: ['tokyo', 'osaka'],
      sort: 'rating',
      page: 3,
    };
    expect(searchHref(state, { page: 3 })).toBe(
      '/search?q=%E5%91%AA%E8%A1%93%E5%BB%BB%E6%88%A6&status=ongoing&pref=tokyo&pref=osaka&sort=rating&page=3'
    );
  });

  it('変更を当てると 1 ページ目に戻る', () => {
    const state: SearchState = { ...EMPTY, q: 'a', page: 4 };
    expect(searchHref(state, { sort: 'reviews' })).toBe('/search?q=a&sort=reviews');
  });
});

describe('toggled / hasFacetFilters', () => {
  it('選んでいれば外し、無ければ足す', () => {
    expect(toggled(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggled(['a'], 'b')).toEqual(['a', 'b']);
  });

  it('絞り込みの有無', () => {
    expect(hasFacetFilters(EMPTY)).toBe(false);
    expect(hasFacetFilters({ ...EMPTY, title: ['x'] })).toBe(true);
    // 語と並び替えは絞り込みに数えない
    expect(hasFacetFilters({ ...EMPTY, q: 'x', sort: 'rating' })).toBe(false);
  });
});
