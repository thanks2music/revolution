import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { listReviewExcerpts } from '@/lib/reviews/excerpts';
import { createTestDataScope, jstDate, type TestDataScope } from '@/test-support/test-data';

// 公開のクライアントは lib/env.ts から接続先を読む。ローカルの Supabase に向ける
jest.mock('@/lib/env', () => {
  const local = jest
    .requireActual<typeof import('@/test-support/local-supabase')>('@/test-support/local-supabase')
    .getLocalSupabaseEnv();
  return {
    env: {
      NEXT_PUBLIC_SUPABASE_URL: local.url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.publishableKey,
      SUPABASE_SECRET_KEY: local.secretKey,
    },
  };
});

/**
 * 開催のページの外に出す口コミ (one-more-time #173)。anon で、公開中で論理削除していない口コミと、
 * 確認済みの開催の口コミだけが見える。企画で絞り、ネタバレを除ける。
 */
describe('口コミの抜粋と一覧の読み出し', () => {
  let data: TestDataScope;

  beforeEach(() => {
    data = createTestDataScope();
  });

  afterEach(async () => {
    await data.cleanup();
  });

  async function review(
    occurrenceId: number,
    fields: { status?: string; has_spoiler?: boolean; deleted?: boolean; body: string }
  ) {
    const author = await data.createMember();
    const { data: row, error } = await data.admin
      .from('reviews')
      .insert({
        occurrence_id: occurrenceId,
        user_id: author.userId,
        status: fields.status ?? 'published',
        rating: 4,
        body: fields.body,
        visited_on: jstDate(-1),
        has_spoiler: fields.has_spoiler ?? false,
        deleted_at: fields.deleted ? new Date().toISOString() : null,
        submitted_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (error) throw error;
    return row.id as number;
  }

  it('企画で絞り、公開中の口コミだけを新しい順に返す。ネタバレは除ける', async () => {
    const event = await data.createEvent();
    const other = await data.createEvent();
    const dates = { startsOn: jstDate(-10), endsOn: jstDate(20) };
    const occ = await data.createOccurrence({ eventId: event.id, verified: true, ...dates });
    const hidden = await data.createOccurrence({ eventId: event.id, verified: false, ...dates });
    const otherOcc = await data.createOccurrence({ eventId: other.id, verified: true, ...dates });

    const first = await review(occ.id, { body: '1 件目' });
    const spoiler = await review(occ.id, { body: 'ネタバレ', has_spoiler: true });
    await review(occ.id, { body: '審査中', status: 'pending' });
    await review(occ.id, { body: '消した', deleted: true });
    await review(hidden.id, { body: '未確認の開催' });
    await review(otherOcc.id, { body: '別の企画' });

    const all = await listReviewExcerpts({ eventIds: [event.id], limit: 10 });
    if (!all) throw new Error('expected a page');
    expect(all.reviews.map(r => r.id)).toEqual([spoiler, first]);
    expect(all.total).toBe(2);
    expect(all.reviews[1]).toMatchObject({ body: '1 件目', hasSpoiler: false });

    const withoutSpoilers = await listReviewExcerpts({
      eventIds: [event.id],
      excludeSpoilers: true,
      limit: 10,
    });
    expect(withoutSpoilers?.reviews.map(r => r.id)).toEqual([first]);
  });

  it('最後のページより先は null (PostgREST の 416 を 404 にするため)', async () => {
    await expect(listReviewExcerpts({ limit: 20, offset: 100000 })).resolves.toBeNull();
  });
});
