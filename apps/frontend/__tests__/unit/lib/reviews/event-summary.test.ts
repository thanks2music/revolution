jest.mock('@/lib/env', () => ({ env: {} }));

import { ratingRangeOf } from '@/lib/reviews/event-summary';

describe('ratingRangeOf', () => {
  const rated = (average: number) => ({
    id: 1,
    status: 'ended' as const,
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
        { id: 2, status: 'ongoing', ratingSum: 0, ratingCount: 0, rating: { kind: 'empty' } },
        { id: 3, status: 'cancelled', ratingSum: 5, ratingCount: 1, rating: { kind: 'none' } },
      ])
    ).toBeNull();
  });
});
