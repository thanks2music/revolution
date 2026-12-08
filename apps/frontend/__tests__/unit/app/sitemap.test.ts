import { beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * `app/sitemap.ts` の検査。**2 つの関心を分けている**。
 *
 * | describe | 何を守るか | いつ変わるか |
 * |---|---|---|
 * | `sitemap (公開ポリシー)` | 公開の前 (空) と後 (全部) に何を載せるか | 変わらない (スイッチを差し替えて両方を見る) |
 * | `buildS2Pages (列挙ロジック)` | S2 の各種別が正しく URL へ写るか | 変わらない |
 *
 * ## なぜ分けたか (2026-08-25 noindex 対応)
 *
 * S2 ルート群を noindex にしたため sitemap から外した (当時の `INCLUDE_S2_ROUTES = false`。
 * 2026-12-06 にサイト全体の `SITE_INDEXABLE` へまとめ、公開までは sitemap を空にした)。
 * ここで列挙テストごと消すと、**PR #303 で直した「S2 ページが sitemap から黙って
 * 漏れる」バグの回帰防止が失われる**。解除時に壊れていることに気づけない。
 *
 * そこで `buildS2Pages` を export し、**フラグと無関係に列挙ロジックを検査し続ける**。
 * 公開ポリシー側は、スイッチを差し替えて公開の前後を両方検査する。
 *
 * ## 元々の存在理由 (PR #303 レビュー指摘)
 *
 * `sitemap.ts` を触った動機が「S2 で追加した開催・企画ページが**sitemap から
 * 黙って漏れていた**」だった。列挙関数単体のテストはあったが、**それが sitemap の
 * エントリへ写っているか**は誰も確認していなかった。
 */

const mockGetAllArticles = jest.fn<() => unknown[]>();
const mockGetArticleUrl = jest.fn<(a: { slug: string }) => string>();
const mockListEventParams = jest.fn<() => Promise<{ event_type: string; id: string }[]>>();
const mockListOccurrenceParams = jest.fn<
  () => Promise<{ event_type: string; id: string; occurrence_slug: string }[]>
>();
const mockListTitleParams = jest.fn<() => Promise<{ slug: string }[]>>();
const mockListVenueParams = jest.fn<() => Promise<{ slug: string }[]>>();

jest.mock('@/lib/env', () => ({
  env: { NEXT_PUBLIC_SITE_URL: 'https://example.com' },
}));
jest.mock('@/lib/mdx/articles', () => ({
  getAllArticles: () => mockGetAllArticles(),
  getArticleUrl: (a: { slug: string }) => mockGetArticleUrl(a),
}));
jest.mock('@/lib/updates/posts', () => ({
  loadUpdates: () => [{ slug: 'legal-pages', date: '2026-12-08' }],
}));
jest.mock('@/lib/event/queries', () => ({
  listEventParams: () => mockListEventParams(),
}));
jest.mock('@/lib/occurrence/queries', () => ({
  listOccurrenceParams: () => mockListOccurrenceParams(),
}));
jest.mock('@/lib/title/queries', () => ({
  listTitleParams: () => mockListTitleParams(),
}));
jest.mock('@/lib/venue/queries', () => ({
  listVenueParams: () => mockListVenueParams(),
}));

/**
 * `indexable` で公開のスイッチ (`SITE_INDEXABLE`) を差し替えて読み込む。公開の前後の両方を検査し、
 * 公開した時に記事や S2 が黙って漏れないようにする。今の値そのものは metadata-title.test.ts が固定する。
 */
async function importSitemap({ indexable }: { indexable: boolean }) {
  jest.doMock('@/lib/metadata', () => ({
    ...jest.requireActual<typeof import('@/lib/metadata')>('@/lib/metadata'),
    SITE_INDEXABLE: indexable,
  }));
  return (await import('@/app/sitemap')).default;
}

async function importBuildS2Pages() {
  return (await import('@/app/sitemap')).buildS2Pages;
}

beforeEach(() => {
  jest.resetModules();
  mockGetAllArticles.mockReset().mockReturnValue([]);
  mockGetArticleUrl.mockReset().mockImplementation((a) => `/articles/${a.slug}`);
  mockListEventParams.mockReset().mockResolvedValue([]);
  mockListOccurrenceParams.mockReset().mockResolvedValue([]);
  mockListTitleParams.mockReset().mockResolvedValue([]);
  mockListVenueParams.mockReset().mockResolvedValue([]);
});

/**
 * `@sentry/nextjs` の手動 mock を **sitemap.ts と同じモジュールレジストリから**取得する。
 *
 * 本 suite は `jest.resetModules()` + 動的 import で sitemap を読み直すため、
 * テストファイル冒頭で静的 import した Sentry は sitemap.ts が掴むものとは
 * **別インスタンス**になり、呼び出しが観測できない。必ず import の後に呼ぶこと。
 */
async function importSentryMock() {
  return (await import('@sentry/nextjs')) as unknown as {
    captureException: jest.Mock;
  };
}

const urls = (entries: { url: string }[]) => entries.map((e) => e.url);

describe('sitemap (公開ポリシー)', () => {
  it('🔴 公開まで (SITE_INDEXABLE = false) は何も載せない', async () => {
    // サイト全体が noindex の間に URL を送ると、Search Console が
    // 「送信された URL に noindex タグが追加されています」と警告する。
    // データが揃っていても載らないことを固定する。
    mockGetAllArticles.mockReturnValue([{ slug: 'abc', date: '2026-01-01' }]);
    mockListEventParams.mockResolvedValue([{ event_type: 'collabo-cafe', id: '2' }]);
    mockListTitleParams.mockResolvedValue([{ slug: 'jujutsu-kaisen' }]);

    const sitemap = await importSitemap({ indexable: false });

    expect(await sitemap()).toEqual([]);
    // 公開まではデータの取得もしない (ビルドで DB を叩かない)
    expect(mockGetAllArticles).not.toHaveBeenCalled();
    expect(mockListEventParams).not.toHaveBeenCalled();
  });

  it('公開した後は、ルート・一覧・記事・S2 をすべて載せる', async () => {
    mockGetAllArticles.mockReturnValue([{ slug: 'abc', date: '2026-01-01' }]);
    mockListEventParams.mockResolvedValue([{ event_type: 'collabo-cafe', id: '2' }]);
    mockListOccurrenceParams.mockResolvedValue([
      { event_type: 'collabo-cafe', id: '2', occurrence_slug: 'tokyo' },
    ]);
    mockListTitleParams.mockResolvedValue([{ slug: 'jujutsu-kaisen' }]);
    mockListVenueParams.mockResolvedValue([{ slug: 'box-cafe-and-space-gems-shibuya' }]);

    const sitemap = await importSitemap({ indexable: true });
    const result = urls(await sitemap());

    expect(result).toEqual(
      expect.arrayContaining([
        'https://example.com',
        'https://example.com/titles',
        'https://example.com/events',
        'https://example.com/venues',
        'https://example.com/about',
        'https://example.com/privacy',
        'https://example.com/terms',
        'https://example.com/guidelines',
        'https://example.com/updates',
        'https://example.com/updates/legal-pages',
        'https://example.com/articles/abc',
        'https://example.com/collabo-cafe/2',
        'https://example.com/collabo-cafe/2/tokyo',
        'https://example.com/titles/jujutsu-kaisen',
        'https://example.com/venues/box-cafe-and-space-gems-shibuya',
      ]),
    );
  });

  it('記事は getArticleUrl 経由で載る (URL 形式の真実源を 1 つに保つ)', async () => {
    // sitemap が URL を自前で組み立てると getArticleUrl と乖離する。
    mockGetAllArticles.mockReturnValue([{ slug: 'abc', date: '2026-01-01' }]);

    const sitemap = await importSitemap({ indexable: true });
    expect(urls(await sitemap())).toContain('https://example.com/articles/abc');
    expect(mockGetArticleUrl).toHaveBeenCalled();
  });

  /**
   * ★ PR #303 レビュー指摘の回帰テスト。
   *
   * 以前は記事と DB 由来ページを**同じ try/catch で囲んでいた**ため、
   * Supabase の一時障害で列挙関数が throw すると**取得済みの記事一覧まで
   * sitemap から丸ごと消えていた**。
   */
  it('記事の取得が throw しても他のページは残り、Sentry に届く', async () => {
    mockGetAllArticles.mockImplementation(() => {
      throw new Error('fs down');
    });
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});

    const sitemap = await importSitemap({ indexable: true });
    const result = urls(await sitemap());

    expect(result).toContain('https://example.com');
    expect(result.some((u) => u.includes('/articles/'))).toBe(false);
    expect(error).toHaveBeenCalled();
    // sitemap からページが消えるのは SEO 事故。console だけでは誰も気づけない。
    const sentry = await importSentryMock();
    expect(sentry.captureException).toHaveBeenCalledWith(expect.anything(), {
      tags: { sitemap: 'articles' },
    });
    error.mockRestore();
  });
});

/**
 * S2 の列挙ロジック。**noindex 期間中も検査し続ける**ため `buildS2Pages` を直接叩く。
 *
 * ここが壊れたまま noindex を解除すると、PR #303 で直したバグがそのまま再発する。
 */
describe('buildS2Pages (列挙ロジック)', () => {
  const BASE = 'https://example.com';

  it('企画ページを listEventParams から列挙する', async () => {
    mockListEventParams.mockResolvedValue([
      { event_type: 'collabo-cafe', id: '2' },
      { event_type: 'pop-up-store', id: '7' },
    ]);

    const buildS2Pages = await importBuildS2Pages();
    const result = urls(await buildS2Pages(BASE));

    expect(result).toContain('https://example.com/collabo-cafe/2');
    expect(result).toContain('https://example.com/pop-up-store/7');
  });

  it('種別の一覧を、企画のある種別だけ 1 回ずつ列挙する', async () => {
    // 企画 0 件の種別は空状態のページなので載せない。種別は企画の列挙から導出する。
    mockListEventParams.mockResolvedValue([
      { event_type: 'collabo-cafe', id: '2' },
      { event_type: 'collabo-cafe', id: '3' },
      { event_type: 'exhibition', id: '9' },
    ]);

    const buildS2Pages = await importBuildS2Pages();
    const result = urls(await buildS2Pages(BASE));

    expect(result.filter((u) => /^https:\/\/example\.com\/[^/]+$/.test(u))).toEqual([
      'https://example.com/collabo-cafe',
      'https://example.com/exhibition',
    ]);
    expect(result).not.toContain('https://example.com/pop-up-store');
  });

  it('開催ページを listOccurrenceParams から列挙する', async () => {
    mockListOccurrenceParams.mockResolvedValue([
      { event_type: 'collabo-cafe', id: '2', occurrence_slug: 'tokyo-shibuya' },
      { event_type: 'collabo-cafe', id: '2', occurrence_slug: 'osaka-umeda' },
    ]);

    const buildS2Pages = await importBuildS2Pages();
    const result = urls(await buildS2Pages(BASE));

    expect(result).toContain('https://example.com/collabo-cafe/2/tokyo-shibuya');
    expect(result).toContain('https://example.com/collabo-cafe/2/osaka-umeda');
  });

  it('作品ハブと集約ビューを listTitleParams から列挙する', async () => {
    mockListTitleParams.mockResolvedValue([{ slug: 'jujutsu-kaisen' }]);

    const buildS2Pages = await importBuildS2Pages();
    const result = urls(await buildS2Pages(BASE));

    expect(result).toContain('https://example.com/titles/jujutsu-kaisen');
    expect(result).toContain('https://example.com/titles/jujutsu-kaisen/articles');
    expect(result).toContain('https://example.com/titles/jujutsu-kaisen/occurrences');
    // カテゴリ絞り込みビューは意図的に載せない (canonical は /articles/{ULID} 側)。
    expect(result.some((u) => u.includes('/articles/collabo-cafe'))).toBe(false);
  });

  it('会場ページを listVenueParams から列挙する', async () => {
    mockListVenueParams.mockResolvedValue([{ slug: 'box-cafe-and-space-gems-shibuya' }]);

    const buildS2Pages = await importBuildS2Pages();
    const result = urls(await buildS2Pages(BASE));

    expect(result).toContain('https://example.com/venues/box-cafe-and-space-gems-shibuya');
  });

  it('全種別をまとめて列挙する', async () => {
    mockListEventParams.mockResolvedValue([{ event_type: 'collabo-cafe', id: '2' }]);
    mockListOccurrenceParams.mockResolvedValue([
      { event_type: 'collabo-cafe', id: '2', occurrence_slug: 'tokyo' },
    ]);
    mockListTitleParams.mockResolvedValue([{ slug: 'jujutsu-kaisen' }]);
    mockListVenueParams.mockResolvedValue([{ slug: 'box-cafe-and-space-gems-shibuya' }]);

    const buildS2Pages = await importBuildS2Pages();
    // type 1 + event 1 + occurrence 1 + title (hub / articles / occurrences) 3 + venue 1
    expect(await buildS2Pages(BASE)).toHaveLength(7);
  });

  it('作品の取得が throw しても他種別は残る (種別ごとの独立 try/catch)', async () => {
    mockListEventParams.mockResolvedValue([{ event_type: 'collabo-cafe', id: '2' }]);
    mockListVenueParams.mockResolvedValue([{ slug: 'shibuya' }]);
    mockListTitleParams.mockRejectedValue(new Error('db down'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});

    const buildS2Pages = await importBuildS2Pages();
    const result = urls(await buildS2Pages(BASE));

    expect(result).toContain('https://example.com/collabo-cafe/2');
    expect(result).toContain('https://example.com/venues/shibuya');
    expect(result.some((u) => u.includes('/titles/'))).toBe(false);
    const sentry = await importSentryMock();
    expect(sentry.captureException).toHaveBeenCalledWith(expect.anything(), {
      tags: { sitemap: 'titles' },
    });
    error.mockRestore();
  });

  it('会場の取得が throw しても他種別は残る', async () => {
    mockListEventParams.mockResolvedValue([{ event_type: 'collabo-cafe', id: '2' }]);
    mockListTitleParams.mockResolvedValue([{ slug: 'jujutsu-kaisen' }]);
    mockListVenueParams.mockRejectedValue(new Error('db down'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});

    const buildS2Pages = await importBuildS2Pages();
    const result = urls(await buildS2Pages(BASE));

    expect(result).toContain('https://example.com/collabo-cafe/2');
    expect(result).toContain('https://example.com/titles/jujutsu-kaisen');
    expect(result.some((u) => u.includes('/venues/'))).toBe(false);
    const sentry = await importSentryMock();
    expect(sentry.captureException).toHaveBeenCalledWith(expect.anything(), {
      tags: { sitemap: 'venues' },
    });
    error.mockRestore();
  });

  it('企画の取得が throw しても他種別は残る', async () => {
    mockListTitleParams.mockResolvedValue([{ slug: 'jujutsu-kaisen' }]);
    mockListEventParams.mockRejectedValue(new Error('db down'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});

    const buildS2Pages = await importBuildS2Pages();
    const result = urls(await buildS2Pages(BASE));

    expect(result).toContain('https://example.com/titles/jujutsu-kaisen');
    expect(result.some((u) => u.includes('/collabo-cafe/'))).toBe(false);
    const sentry = await importSentryMock();
    expect(sentry.captureException).toHaveBeenCalledWith(expect.anything(), {
      tags: { sitemap: 'events' },
    });
    error.mockRestore();
  });
});
