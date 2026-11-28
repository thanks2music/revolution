jest.mock('@/lib/env', () => ({ env: {} }));

import * as Sentry from '@sentry/nextjs';

import { cardRating, loadPhotoCounts, withCardRatings } from '@/lib/reviews/card-rating';
import type { createPublicClient } from '@/lib/supabase/public';

type Client = ReturnType<typeof createPublicClient>;

/** `from(...).select(...).in(...)` だけを持つ偽の client。呼ばれた引数を記録する */
function fakeClient(result: { data: unknown; error: { message: string } | null }) {
  const calls: { table: string; ids: number[] }[] = [];
  const client = {
    from: (table: string) => ({
      select: () => ({
        in: (_column: string, ids: number[]) => {
          calls.push({ table, ids });
          return Promise.resolve(result);
        },
      }),
    }),
  } as unknown as Client;
  return { client, calls };
}

describe('cardRating', () => {
  it.each(['scheduled', 'unscheduled', 'cancelled'] as const)('%s は評価の欄を出さない', status => {
    expect(cardRating({ status, ratingSum: 9, ratingCount: 2, photoCount: 3 })).toEqual({
      kind: 'none',
    });
  });

  it.each(['ongoing', 'ended'] as const)('%s で 0 件は「口コミ 0件」', status => {
    expect(cardRating({ status, ratingSum: 0, ratingCount: 0, photoCount: 0 })).toEqual({
      kind: 'empty',
    });
  });

  it('開催中は ★平均 (件数) だけで、写真の枚数は出さない', () => {
    expect(cardRating({ status: 'ongoing', ratingSum: 9, ratingCount: 2, photoCount: 5 })).toEqual({
      kind: 'rated',
      average: 4.5,
      count: 2,
      photoCount: null,
    });
  });

  it('終わった開催は写真の枚数も出す', () => {
    expect(cardRating({ status: 'ended', ratingSum: 13, ratingCount: 3, photoCount: 7 })).toEqual({
      kind: 'rated',
      average: 4.3,
      count: 3,
      photoCount: 7,
    });
  });

  it('写真の枚数が読めなかった時は、写真の枚数なしで出す', () => {
    expect(
      cardRating({ status: 'ended', ratingSum: 4, ratingCount: 1, photoCount: null })
    ).toMatchObject({ kind: 'rated', photoCount: null });
  });
});

describe('loadPhotoCounts', () => {
  it('開催が無ければ問い合わせない', async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await expect(loadPhotoCounts(client, [])).resolves.toEqual(new Map());
    expect(calls).toEqual([]);
  });

  it('ビューに行が無い開催は 0 枚', async () => {
    const { client, calls } = fakeClient({
      data: [{ occurrence_id: 1, photo_count: 4 }],
      error: null,
    });
    await expect(loadPhotoCounts(client, [1, 2])).resolves.toEqual(
      new Map([
        [1, 4],
        [2, 0],
      ])
    );
    expect(calls).toEqual([{ table: 'occurrence_photo_counts', ids: [1, 2] }]);
  });

  it('読めなかった時は null を返し、Sentry に送る', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'boom' } });
    await expect(loadPhotoCounts(client, [1])).resolves.toBeNull();
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { query: 'occurrence_photo_counts' },
    });
  });
});

describe('withCardRatings', () => {
  const row = (id: number, status: 'ongoing' | 'ended' | 'scheduled', ratingCount: number) => ({
    id,
    status,
    ratingSum: ratingCount * 4,
    ratingCount,
  });

  it('写真の枚数は、口コミのある終わった開催の分だけを 1 回で読む', async () => {
    const { client, calls } = fakeClient({
      data: [{ occurrence_id: 2, photo_count: 6 }],
      error: null,
    });
    const rows = await withCardRatings(client, [
      row(1, 'ongoing', 2),
      row(2, 'ended', 3),
      row(3, 'ended', 0),
      row(4, 'scheduled', 0),
    ]);
    expect(calls).toEqual([{ table: 'occurrence_photo_counts', ids: [2] }]);
    expect(rows.map(r => r.rating)).toEqual([
      { kind: 'rated', average: 4, count: 2, photoCount: null },
      { kind: 'rated', average: 4, count: 3, photoCount: 6 },
      { kind: 'empty' },
      { kind: 'none' },
    ]);
  });
});
