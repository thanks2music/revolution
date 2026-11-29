import { beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * `lib/search/queries.ts` のテスト (Layer 2、外部副作用境界)。
 * 公開のクライアントと管理クライアントを差し替え、行の形の変換と、別名が読めない時の扱いを固定する
 */

jest.mock('server-only', () => ({}));
// キャッシュは素通しにする (テストごとに読み直させる)
jest.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));

const mockCreatePublicClient = jest.fn();
const mockHasCredentials = jest.fn<() => boolean>();
const mockCreateAdminClient = jest.fn();

jest.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => mockCreatePublicClient(),
  hasPublicSupabaseCredentials: () => mockHasCredentials(),
}));
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockCreateAdminClient(),
}));

type QueryResult = { data: unknown; error: unknown };

function makeClient(byTable: Record<string, QueryResult>, calls: string[] = []) {
  return {
    from: (table: string) => {
      const result = byTable[table] ?? { data: [], error: null };
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'order', 'range']) {
        chain[method] = (...args: unknown[]) => {
          calls.push(`${table}.${method}(${args.map(arg => JSON.stringify(arg)).join(', ')})`);
          return chain;
        };
      }
      chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
      return chain;
    },
  };
}

const row = (over: Record<string, unknown> = {}) => ({
  id: 22,
  eventId: 8,
  slug: 'box-cafe-nagoya-1',
  status: 'ended',
  startsOn: '2026-07-09',
  endsOn: '2026-08-23',
  ratingSum: 9,
  ratingCount: 2,
  venueLabel: null,
  venues: { slug: 'box-cafe-nagoya-1', name: 'BOX cafe 名古屋', prefecture: '愛知県', city: '名古屋市中村区' },
  events: {
    id: 8,
    name: '呪術廻戦カフェ',
    primaryCategory: { slug: 'collabo-cafe', name: 'コラボカフェ' },
    eventTitles: [
      { titles: { slug: 'spy-family', name: 'SPY×FAMILY' } },
      { titles: { slug: 'jujutsu-kaisen', name: '呪術廻戦' } },
      { titles: null },
    ],
  },
  ...over,
});

async function load() {
  const { loadSearchIndex } = await import('@/lib/search/queries');
  return loadSearchIndex();
}

beforeEach(() => {
  jest.resetModules();
  mockCreatePublicClient.mockReset();
  mockCreateAdminClient.mockReset();
  mockHasCredentials.mockReturnValue(true);
});

describe('loadSearchIndex', () => {
  it('開催を検索の形にする。企画の無い開催は落とす', async () => {
    const calls: string[] = [];
    mockCreatePublicClient.mockReturnValue(
      makeClient(
        {
          occurrence_view: {
            data: [row(), row({ id: 23, events: null }), row({ id: 24, venues: null, venueLabel: '特設会場' })],
            error: null,
          },
        },
        calls
      )
    );
    mockCreateAdminClient.mockReturnValue(null);

    const index = await load();

    expect(index.occurrences.map(o => o.id)).toEqual([22, 24]);
    expect(index.occurrences[0]).toEqual({
      id: 22,
      eventId: 8,
      slug: 'box-cafe-nagoya-1',
      status: 'ended',
      startsOn: '2026-07-09',
      endsOn: '2026-08-23',
      ratingSum: 9,
      ratingCount: 2,
      eventName: '呪術廻戦カフェ',
      primaryCategory: { slug: 'collabo-cafe', name: 'コラボカフェ' },
      // 名前順、null は落とす
      titles: [
        { slug: 'spy-family', name: 'SPY×FAMILY' },
        { slug: 'jujutsu-kaisen', name: '呪術廻戦' },
      ].sort((a, b) => a.name.localeCompare(b.name, 'ja')),
      venueSlug: 'box-cafe-nagoya-1',
      venueName: 'BOX cafe 名古屋',
      prefecture: '愛知県',
      city: '名古屋市中村区',
    });
    // 会場マスタの無い開催は、開催の会場の表記を使う
    expect(index.occurrences[1]).toMatchObject({ venueSlug: null, venueName: '特設会場', prefecture: null });
    // 管理クライアントが無い (secret key が無い) 時は別名なし
    expect(index.titleAliases).toEqual({});
    expect(calls).toContain('occurrence_view.order("id")');
  });

  it('別名を管理クライアントで読み、slug ごとにまとめる', async () => {
    mockCreatePublicClient.mockReturnValue(makeClient({ occurrence_view: { data: [], error: null } }));
    mockCreateAdminClient.mockReturnValue(
      makeClient({
        title_aliases: {
          data: [
            { alias: 'ヒロアカ', owner: { slug: 'boku-no-hero-academia' } },
            { alias: 'boku-no-hero-academia', owner: [{ slug: 'boku-no-hero-academia' }] },
            { alias: '持ち主なし', owner: null },
          ],
          error: null,
        },
        venue_aliases: { data: [{ alias: '渋谷PARCO', owner: { slug: 'shibuya-parco' } }], error: null },
      })
    );

    const index = await load();

    expect(index.titleAliases).toEqual({ 'boku-no-hero-academia': ['ヒロアカ', 'boku-no-hero-academia'] });
    expect(index.venueAliases).toEqual({ 'shibuya-parco': ['渋谷PARCO'] });
  });

  it('別名が読めない時は別名なしで返し、Sentry に送る', async () => {
    mockCreatePublicClient.mockReturnValue(makeClient({ occurrence_view: { data: [row()], error: null } }));
    mockCreateAdminClient.mockReturnValue(
      makeClient({ title_aliases: { data: null, error: { message: 'boom' } } })
    );

    const index = await load();
    // resetModules の後の Sentry (queries.ts が読んだ物) を見る
    const Sentry = await import('@sentry/nextjs');

    expect(index.occurrences).toHaveLength(1);
    expect(index.titleAliases).toEqual({});
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { query: 'title_aliases' },
    });
  });

  it('開催が読めない時は投げる (検索の画面をエラーにする)', async () => {
    mockCreatePublicClient.mockReturnValue(
      makeClient({ occurrence_view: { data: null, error: { message: 'down' } } })
    );
    mockCreateAdminClient.mockReturnValue(null);

    await expect(load()).rejects.toThrow('failed to fetch search occurrences');
  });

  it('資格情報の無いビルドでは空', async () => {
    mockHasCredentials.mockReturnValue(false);
    await expect(load()).resolves.toEqual({
      occurrences: [],
      titleAliases: {},
      venueAliases: {},
      names: { title: {}, type: {} },
    });
    expect(mockCreatePublicClient).not.toHaveBeenCalled();
  });
});
