const mockCreatePublicClient = jest.fn();
jest.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => mockCreatePublicClient(),
  hasPublicSupabaseCredentials: () => true,
}));

import { listReviewExcerpts, loadReviewListPage, toReviewExcerpt } from '@/lib/reviews/excerpts';

const ROW = {
  id: 7,
  rating: 4,
  body: '楽しかった',
  visited_month: '2026-07-01',
  attendance: 'walk_in' as const,
  food_cost_band: '2000_3000' as const,
  goods_cost_band: null,
  has_spoiler: false,
  profiles: { display_name: 'みかん', username: 'mikan', withdrawn_at: null },
  occurrence: {
    slug: 'shibuya-parco',
    venue_label: null,
    venues: { name: '渋谷パルコ' },
    events: { id: 12, name: '呪術廻戦 × OH MY CAFE', primaryCategory: { slug: 'collabo-cafe' } },
  },
};

/** 呼ばれたフィルタを記録し、最後に result を返す PostgREST 風のチェーン */
function fakeClient(result: { data: unknown; error: unknown; count: number | null }) {
  const calls: [string, ...unknown[]][] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'is', 'in', 'order', 'range']) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return { client: chain, calls };
}

describe('toReviewExcerpt', () => {
  it('どの開催の口コミかを「企画名 会場名」と開催のページの URL で持つ', () => {
    expect(toReviewExcerpt(ROW)).toMatchObject({
      visitedMonth: '2026-07',
      authorName: 'みかん',
      occurrenceName: '呪術廻戦 × OH MY CAFE 渋谷パルコ',
      occurrenceUrl: '/collabo-cafe/12/shibuya-parco',
    });
  });

  it('会場マスタが無ければ venue_label、どちらも無ければ企画名だけ', () => {
    const occurrence = (venueLabel: string | null) => ({
      ...ROW.occurrence,
      venues: null,
      venue_label: venueLabel,
    });
    expect(toReviewExcerpt({ ...ROW, occurrence: occurrence('5F') }).occurrenceName).toBe(
      '呪術廻戦 × OH MY CAFE 5F'
    );
    expect(toReviewExcerpt({ ...ROW, occurrence: occurrence(null) }).occurrenceName).toBe(
      '呪術廻戦 × OH MY CAFE'
    );
  });

  it('退会した会員の名前は出さない', () => {
    expect(
      toReviewExcerpt({
        ...ROW,
        profiles: { ...ROW.profiles, withdrawn_at: '2026-08-01T00:00:00Z' },
      }).authorName
    ).toBeNull();
  });
});

describe('listReviewExcerpts', () => {
  it('公開中の口コミを新しい順に、ページの範囲で読み、件数を返す', async () => {
    const { client, calls } = fakeClient({ data: [ROW], error: null, count: 41 });
    mockCreatePublicClient.mockReturnValue(client);

    const page = await listReviewExcerpts({ limit: 20, offset: 20 });
    if (!page) throw new Error('expected a page');

    expect(page.total).toBe(41);
    expect(calls).toContainEqual(['select', expect.any(String), { count: 'exact' }]);
    expect(page.reviews.map(review => review.id)).toEqual([7]);
    expect(calls).toEqual(
      expect.arrayContaining([
        ['eq', 'status', 'published'],
        ['is', 'deleted_at', null],
        ['order', 'submitted_at', { ascending: false }],
        ['range', 20, 39],
      ])
    );
    expect(calls.some(([method]) => method === 'in')).toBe(false);
  });

  it('企画で絞り、ネタバレを除く', async () => {
    const { client, calls } = fakeClient({ data: [], error: null, count: 0 });
    mockCreatePublicClient.mockReturnValue(client);

    await listReviewExcerpts({ eventIds: [3, 4], excludeSpoilers: true, limit: 2 });

    expect(calls).toEqual(
      expect.arrayContaining([
        ['in', 'occurrence.event_id', [3, 4]],
        ['eq', 'has_spoiler', false],
        ['range', 0, 1],
      ])
    );
  });

  it('開催で絞る (検索の結果の口コミ)', async () => {
    const { client, calls } = fakeClient({ data: [], error: null, count: 0 });
    mockCreatePublicClient.mockReturnValue(client);

    await listReviewExcerpts({ occurrenceIds: [5, 6], excludeSpoilers: true, limit: 2 });

    expect(calls).toEqual(expect.arrayContaining([['in', 'occurrence_id', [5, 6]]]));
  });

  it('開催が 0 件なら問い合わせない', async () => {
    mockCreatePublicClient.mockClear();
    await expect(listReviewExcerpts({ occurrenceIds: [], limit: 2 })).resolves.toEqual({
      reviews: [],
      total: 0,
    });
    expect(mockCreatePublicClient).not.toHaveBeenCalled();
  });

  it('企画が 0 件なら問い合わせない', async () => {
    mockCreatePublicClient.mockClear();
    await expect(listReviewExcerpts({ eventIds: [], limit: 2 })).resolves.toEqual({
      reviews: [],
      total: 0,
    });
    expect(mockCreatePublicClient).not.toHaveBeenCalled();
  });

  it('最後より先のページ (PostgREST の 416、PGRST103) は空のページにする', async () => {
    const { client } = fakeClient({
      data: null,
      error: { code: 'PGRST103', message: 'offset' },
      count: null,
    });
    mockCreatePublicClient.mockReturnValue(client);
    await expect(listReviewExcerpts({ limit: 20, offset: 980 })).resolves.toBeNull();
  });

  it('読めなかった時は投げる', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'boom' }, count: null });
    mockCreatePublicClient.mockReturnValue(client);
    await expect(listReviewExcerpts({ limit: 2 })).rejects.toThrow(/boom/);
  });

  it('件数を使わない所では数えない', async () => {
    const { client, calls } = fakeClient({ data: [], error: null, count: null });
    mockCreatePublicClient.mockReturnValue(client);
    await listReviewExcerpts({ limit: 10, withCount: false });
    expect(calls).toContainEqual(['select', expect.any(String), undefined]);
  });
});

describe('loadReviewListPage', () => {
  it.each([['0'], ['abc']])('?page=%s は問い合わせずに null (404)', async raw => {
    mockCreatePublicClient.mockClear();
    await expect(loadReviewListPage(raw)).resolves.toBeNull();
    expect(mockCreatePublicClient).not.toHaveBeenCalled();
  });

  it('20 件ずつ数えて、ページの数と範囲を決める', async () => {
    const { client, calls } = fakeClient({ data: [ROW], error: null, count: 41 });
    mockCreatePublicClient.mockReturnValue(client);
    await expect(loadReviewListPage('3', [12])).resolves.toMatchObject({
      page: 3,
      totalPages: 3,
      total: 41,
    });
    expect(calls).toContainEqual(['range', 40, 59]);
  });

  it('件数を超えたページは null (404)。0 件の 1 ページ目は空のページ', async () => {
    const empty = fakeClient({ data: [], error: null, count: 0 });
    mockCreatePublicClient.mockReturnValue(empty.client);
    await expect(loadReviewListPage(undefined)).resolves.toMatchObject({ page: 1, totalPages: 1 });

    const pastEnd = fakeClient({
      data: null,
      error: { code: 'PGRST103', message: 'offset' },
      count: null,
    });
    mockCreatePublicClient.mockReturnValue(pastEnd.client);
    await expect(loadReviewListPage('9')).resolves.toBeNull();
  });
});
