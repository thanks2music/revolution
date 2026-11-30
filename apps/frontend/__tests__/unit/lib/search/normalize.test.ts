import { describe, expect, it } from '@jest/globals';

import {
  MAX_SEARCH_QUERY_LENGTH,
  cleanQuery,
  normalizeForSearch,
  toSearchTerms,
} from '@/lib/search/normalize';

/** 検索の語の整え方 (Layer 1) */
describe('normalizeForSearch', () => {
  it('全角英数と大文字を寄せる', () => {
    expect(normalizeForSearch('ＯＨ ＭＹ ＣＡＦＥ')).toBe('ohmycafe');
  });

  it('カタカナをひらがなに寄せる', () => {
    expect(normalizeForSearch('コラボカフェ')).toBe(normalizeForSearch('こらぼかふぇ'));
  });

  it('中点・スラッシュ・空白・× を無視する', () => {
    expect(normalizeForSearch('トイ・ストーリー5')).toBe(normalizeForSearch('トイストーリー５'));
    expect(normalizeForSearch('ローグ・ワン/スター・ウォーズ')).toBe(
      normalizeForSearch('ローグワンスターウォーズ')
    );
    expect(normalizeForSearch('呪術廻戦 × OH MY CAFE')).toBe(normalizeForSearch('呪術廻戦ohmycafe'));
  });

  it('制御文字を除く (照合の対象の欄の区切りに使う文字を、語に入れさせない)', () => {
    expect(normalizeForSearch('\u0001呪術\u0000廻戦')).toBe('呪術廻戦');
    expect(toSearchTerms('\u0001')).toEqual([]);
  });

  it('長音は残す', () => {
    expect(normalizeForSearch('カフェー')).not.toBe(normalizeForSearch('カフェ'));
  });

  it('漢字はそのまま', () => {
    expect(normalizeForSearch('呪術廻戦')).toBe('呪術廻戦');
  });
});

describe('cleanQuery', () => {
  it('前後の空白を除き、全角の空白も寄せる', () => {
    expect(cleanQuery('　呪術廻戦　大阪　')).toBe('呪術廻戦 大阪');
  });

  it('上限で切る', () => {
    expect(cleanQuery('あ'.repeat(MAX_SEARCH_QUERY_LENGTH + 10))).toHaveLength(MAX_SEARCH_QUERY_LENGTH);
  });

  it('無い時は空文字', () => {
    expect(cleanQuery(undefined)).toBe('');
    expect(cleanQuery(null)).toBe('');
  });
});

describe('toSearchTerms', () => {
  it('全角の空白でも区切る', () => {
    expect(toSearchTerms('呪術廻戦　大阪')).toEqual(['呪術廻戦', '大阪']);
  });

  it('記号だけの語と重複を落とす', () => {
    expect(toSearchTerms('・ 呪術廻戦 呪術廻戦 ×')).toEqual(['呪術廻戦']);
  });

  it('空なら空の配列', () => {
    expect(toSearchTerms('   ')).toEqual([]);
  });
});
