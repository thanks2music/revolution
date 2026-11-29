import { describe, expect, it } from '@jest/globals';

import { toReviewTickerItems } from '@/lib/home/review-ticker';
import type { ReviewExcerpt } from '@/lib/reviews/excerpts';

const review = (overrides: Partial<ReviewExcerpt>): ReviewExcerpt => ({
  id: 1,
  rating: 4,
  body: '五条パフェが想像より大きい',
  visitedMonth: '2026-07',
  attendance: null,
  foodCostBand: null,
  goodsCostBand: null,
  hasSpoiler: false,
  authorName: 'みかん',
  occurrenceName: '呪術廻戦 × OH MY CAFE 渋谷パルコ',
  occurrenceUrl: '/collabo-cafe/3/shibuya-parco',
  ...overrides,
});

/** ホームの口コミの帯の 1 行 (Layer 1) */
describe('toReviewTickerItems', () => {
  it('本文の 1 行目を出し、開催のページへリンクする', () => {
    expect(toReviewTickerItems([review({ body: '\n  平日は空いていた\n2 行目' })])).toEqual([
      { id: 1, rating: 4, text: '平日は空いていた', href: '/collabo-cafe/3/shibuya-parco' },
    ]);
  });

  it('ネタバレの口コミは本文を出さず、開催の名前にする', () => {
    const [item] = toReviewTickerItems([review({ hasSpoiler: true })]);
    expect(item.text).toBe('呪術廻戦 × OH MY CAFE 渋谷パルコ');
  });

  it('本文が無い・空白だけの口コミも、開催の名前にする', () => {
    const items = toReviewTickerItems([review({ id: 1, body: null }), review({ id: 2, body: ' \n ' })]);
    expect(items.map((i) => i.text)).toEqual([
      '呪術廻戦 × OH MY CAFE 渋谷パルコ',
      '呪術廻戦 × OH MY CAFE 渋谷パルコ',
    ]);
  });
});
