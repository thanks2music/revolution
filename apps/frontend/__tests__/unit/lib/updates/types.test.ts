import { filterUpdates, formatUpdateDate } from '@/lib/updates/types';

describe('filterUpdates', () => {
  const items = [
    { slug: 'a', type: 'feature' as const },
    { slug: 'b', type: 'fix' as const },
    { slug: 'c', type: 'feature' as const },
  ];

  it('all なら全部を同じ順で返す', () => {
    expect(filterUpdates(items, 'all').map(i => i.slug)).toEqual(['a', 'b', 'c']);
  });

  it('種類で絞る (並びは変えない)', () => {
    expect(filterUpdates(items, 'feature').map(i => i.slug)).toEqual(['a', 'c']);
    expect(filterUpdates(items, 'maintenance')).toEqual([]);
  });
});

describe('formatUpdateDate', () => {
  it('YYYY-MM-DD を YYYY.MM.DD にする', () => {
    expect(formatUpdateDate('2026-12-08')).toBe('2026.12.08');
  });
});
