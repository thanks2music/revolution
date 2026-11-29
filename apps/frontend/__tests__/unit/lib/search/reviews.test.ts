import { describe, expect, it } from '@jest/globals';

import {
  MAX_REVIEW_OCCURRENCE_IDS,
  reviewScope,
  singleMatchedTitleSlug,
} from '@/lib/search/reviews';
import type { SearchOccurrence, SearchResult, TitleHit } from '@/lib/search/search';

const EMPTY: SearchResult = {
  terms: [],
  exactTitle: null,
  titles: [],
  events: [],
  venues: [],
  matchedIds: [],
  occurrences: [],
  facets: { status: [], pref: [], type: [], title: [] },
  activeFilters: [],
};

const occurrences = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: i + 1 }) as SearchOccurrence);
const title = (slug: string): TitleHit => ({ slug, name: slug, occurrenceCount: 1, reviewCount: 0 });

/** 検索の結果に出す口コミの選び方 (Layer 1) */
describe('reviewScope', () => {
  it('語も絞り込みも無ければ、全部の開催の口コミ', () => {
    expect(reviewScope({ ...EMPTY, occurrences: occurrences(3) }, false)).toEqual({
      kind: 'results',
      occurrenceIds: undefined,
      truncated: false,
    });
  });

  it('当たった開催の口コミ', () => {
    expect(reviewScope({ ...EMPTY, terms: ['a'], occurrences: occurrences(2) }, false)).toEqual({
      kind: 'results',
      occurrenceIds: [1, 2],
      truncated: false,
    });
  });

  it('上限を超えたら並びの上から取り、切ったことを返す', () => {
    const scope = reviewScope({ ...EMPTY, terms: ['a'], occurrences: occurrences(MAX_REVIEW_OCCURRENCE_IDS + 1) }, false);
    expect(scope.kind === 'results' && scope.occurrenceIds).toHaveLength(MAX_REVIEW_OCCURRENCE_IDS);
    expect(scope.kind === 'results' && scope.truncated).toBe(true);
  });

  it('絞り込みのせいで 0 件なら、語だけで当たった開催の口コミ', () => {
    expect(reviewScope({ ...EMPTY, terms: ['a'], matchedIds: [4, 5] }, true)).toEqual({
      kind: 'unfiltered',
      occurrenceIds: [4, 5],
    });
  });

  it('語が何にも当たらなければ新着の口コミ', () => {
    expect(reviewScope({ ...EMPTY, terms: ['a'] }, false)).toEqual({ kind: 'latest' });
    // 絞り込みがあっても、語だけでも当たらなければ新着
    expect(reviewScope({ ...EMPTY, terms: ['a'] }, true)).toEqual({ kind: 'latest' });
  });
});

describe('singleMatchedTitleSlug', () => {
  it('当たった作品がちょうど 1 つの時だけ、その作品', () => {
    expect(singleMatchedTitleSlug({ ...EMPTY, exactTitle: title('a') })).toBe('a');
    expect(singleMatchedTitleSlug({ ...EMPTY, titles: [title('b')] })).toBe('b');
  });

  it('大きいカードのほかにも作品が当たっていれば null', () => {
    expect(singleMatchedTitleSlug({ ...EMPTY, exactTitle: title('a'), titles: [title('b')] })).toBeNull();
    expect(singleMatchedTitleSlug({ ...EMPTY, titles: [title('a'), title('b')] })).toBeNull();
    expect(singleMatchedTitleSlug(EMPTY)).toBeNull();
  });
});
