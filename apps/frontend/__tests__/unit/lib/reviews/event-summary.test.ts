jest.mock('@/lib/env', () => ({ env: {} }));

import { mergeStatRows, ratingRangeOf } from '@/lib/reviews/event-summary';

describe('mergeStatRows', () => {
  it('同じ次元・同じ値の件数を足し、ほかは分けたまま', () => {
    expect(
      mergeStatRows([
        { dimension: 'attendance', value: 'walk_in', count: 2 },
        { dimension: 'attendance', value: 'walk_in', count: 3 },
        { dimension: 'attendance', value: 'lottery', count: 1 },
        { dimension: 'rating', value: '5', count: 4 },
      ])
    ).toEqual([
      { dimension: 'attendance', value: 'walk_in', count: 5 },
      { dimension: 'attendance', value: 'lottery', count: 1 },
      { dimension: 'rating', value: '5', count: 4 },
    ]);
  });
});

describe('ratingRangeOf', () => {
  const rated = (average: number) => ({
    id: 1,
    ratingSum: 0,
    ratingCount: 1,
    rating: { kind: 'rated' as const, average, count: 1, photoCount: null },
  });

  it('評価のある会場の平均の最小と最大', () => {
    expect(ratingRangeOf([rated(4.2), rated(4.0), rated(4.1)])).toEqual({ min: 4, max: 4.2 });
  });

  it('評価のある会場が 1 つ以下なら出さない (0 件・評価の欄が無い会場は数えない)', () => {
    expect(
      ratingRangeOf([
        rated(4.2),
        { id: 2, ratingSum: 0, ratingCount: 0, rating: { kind: 'empty' } },
        { id: 3, ratingSum: 5, ratingCount: 1, rating: { kind: 'none' } },
      ])
    ).toBeNull();
  });
});
