import { describe, expect, it, jest } from '@jest/globals';

/**
 * ページタイトルに**サイト名が二重に出ない**ことを固定する。
 *
 * ## なぜこのテストが必要か (PR #327)
 *
 * `generateBasicMetadata()` は `title.template = '%s | ${siteConfig.name}'` を
 * 定義しているのに、ネストした 6 ページが `title: '… — Revolution'` と
 * **サイト名を直書き**していたため、テンプレートが二重適用され
 * `すべての記事 — Revolution | Revolution` が本番に出ていた。
 *
 * このバグが検出されなかったのは、`app/page.tsx` が root layout と
 * **同一セグメント**で `title.template` の適用対象外だったため。
 * トップだけ正常に見えており、目視では気づけなかった。
 *
 * したがって固定すべき不変条件は 2 つある:
 *
 * 1. root layout がサイト名を付与するテンプレートを持つこと
 * 2. **ネストしたページはサイト名を自分で持たないこと** (二重付与の防止)
 */

const mockGetEventDetail = jest.fn<() => Promise<unknown>>();
const mockGetOccurrenceDetail = jest.fn<() => Promise<unknown>>();

jest.mock('server-only', () => ({}));
jest.mock('@/lib/event/queries', () => ({
  getEventDetail: () => mockGetEventDetail(),
  listEventParams: () => Promise.resolve([]),
}));
jest.mock('@/lib/occurrence/queries', () => ({
  getOccurrenceDetail: () => mockGetOccurrenceDetail(),
  listOccurrenceParams: () => Promise.resolve([]),
}));
// 企画・開催のページは URL の種別 (`/{種別}/…`) が実在するかを先に確かめる。
jest.mock('@/lib/category/queries', () => ({
  getCategory: () => Promise.resolve({ slug: 'collabo-cafe', name: 'コラボカフェ' }),
  listCategoryParams: () => Promise.resolve([]),
}));

// 企画のページはアイキャッチを記事から選ぶ (`eventEyecatch`)。記事の一覧 (`article-index.json`) は
// コミットしておらず、CI の Test では生成しないので、空の一覧を返す。
jest.mock('@/lib/mdx/articles', () => ({
  ...jest.requireActual<object>('@/lib/mdx/articles'),
  getAllArticles: () => [],
}));

// 規約のページ (`/privacy` など) は MDX を描く。next-mdx-remote は ESM だけで jest (CJS) では読めず、
// ここで見るのは metadata だけなので、描画の部品は空にする。
jest.mock('@/components/mdx', () => ({ CustomMDX: () => null }));

jest.mock('@/lib/env', () => ({
  env: {
    NEXT_PUBLIC_SITE_NAME: 'テストサイト名',
    NEXT_PUBLIC_SITE_DESCRIPTION: 'テスト説明',
    NEXT_PUBLIC_SITE_URL: 'https://example.com',
  },
}));

describe('metadata の title 合成', () => {
  it('root layout はサイト名を付与するテンプレートを持つ', async () => {
    const { generateBasicMetadata, siteConfig } = await import('@/lib/metadata');
    const title = generateBasicMetadata().title as { default: string; template: string };

    expect(title.template).toBe(`%s | ${siteConfig.name}`);
    expect(title.default).toBe(siteConfig.name);
  });

  it('静的 metadata のページの title はサイト名を含まない (テンプレートが付与するため)', async () => {
    const { siteConfig } = await import('@/lib/metadata');

    const pages = [
      '@/app/articles/(list)/page',
      '@/app/mypage/page',
      '@/app/login/page',
      '@/app/onboarding/page',
      '@/app/privacy/page',
      '@/app/terms/page',
      '@/app/guidelines/page',
      '@/app/updates/page',
      '@/app/contact/page',
      '@/app/feedback/page',
    ];

    for (const path of pages) {
      const mod = (await import(path)) as { metadata: { title?: unknown } };
      const title = mod.metadata.title;

      expect(typeof title).toBe('string');
      expect(title as string).not.toContain(siteConfig.name);
    }
  });

  /**
   * トップだけは**逆向きの不変条件**を持つ。root layout と同一セグメントで
   * `title.template` が適用されないため、サイト名を自分で組み立てる必要がある。
   *
   * 下層の「含まない」だけを固定すると、誰かが「他ページに揃えよう」として
   * トップからサイト名を落としても検出できない。対で固定する。
   */
  it('お問い合わせとご要望のページは検索に出さない', async () => {
    for (const path of ['@/app/contact/page', '@/app/feedback/page']) {
      const mod = (await import(path)) as { metadata: { robots?: unknown } };
      expect(mod.metadata.robots).toEqual({ index: false, follow: false });
    }
  });

  it('トップの title はサイト名をちょうど 1 回、先頭に持つ', async () => {
    const { siteConfig } = await import('@/lib/metadata');
    const mod = (await import('@/app/page')) as { metadata: { title?: unknown } };
    const title = mod.metadata.title as string;

    expect(typeof title).toBe('string');
    expect(title.startsWith(`${siteConfig.name} | `)).toBe(true);
    expect(title.split(siteConfig.name).length - 1).toBe(1);
  });

  it('アップデート情報の 1 件の title は記事の見出しで、サイト名を含まない', async () => {
    const { siteConfig } = await import('@/lib/metadata');
    const page = (await import('@/app/updates/[slug]/page')) as {
      generateStaticParams: () => { slug: string }[];
      generateMetadata: (p: unknown) => Promise<{ title?: unknown }>;
    };

    const [first] = page.generateStaticParams();
    const meta = await page.generateMetadata({ params: Promise.resolve(first) });
    expect(typeof meta.title).toBe('string');
    expect(meta.title as string).not.toContain(siteConfig.name);

    // ファイルの無い slug は metadata を作らない (ページは dynamicParams = false で 404)
    expect(
      await page.generateMetadata({ params: Promise.resolve({ slug: 'no-such-update' }) }),
    ).toEqual({});
  });

  /**
   * 動的 metadata の 2 ページも本 PR で直した対象なので同じ不変条件を固定する。
   * 静的 metadata と違い `generateMetadata()` を実行しないと title が得られない
   * ため、データ取得だけを mock して呼び出す。
   *
   * **見つからない場合の早期 return も対象**にする。ここは
   * `generateContentMetadata` を経由せず素の `Metadata` を返す唯一の経路で、
   * 元のバグ (`'企画情報が見つかりません — Revolution'`) が実際に存在した箇所。
   */
  it('動的 metadata (events 系) の title もサイト名を含まない', async () => {
    const { siteConfig } = await import('@/lib/metadata');

    const eventPage = (await import('@/app/[event_type]/[id]/page')) as {
      generateMetadata: (p: unknown) => Promise<{ title?: unknown }>;
    };
    const occurrencePage = (await import('@/app/[event_type]/[id]/[occurrence_slug]/page')) as {
      generateMetadata: (p: unknown) => Promise<{ title?: unknown }>;
    };

    // (a) データが取れた場合
    mockGetEventDetail.mockResolvedValue({
      event: {
        id: 'evt_1',
        name: 'テスト企画',
        description: null,
        officialUrl: null,
        primaryCategory: { slug: 'collabo-cafe', name: 'コラボカフェ' },
      },
      titles: [],
      occurrences: [],
      relatedEvents: [],
    });
    mockGetOccurrenceDetail.mockResolvedValue({
      event: {
        id: 'evt_1',
        name: 'テスト企画',
        primaryCategory: { slug: 'collabo-cafe', name: 'コラボカフェ' },
      },
      occurrence: { slug: 'shibuya', venueName: 'テスト会場', startsOn: null, endsOn: null },
      titles: [],
      siblings: [],
    });

    const eventMeta = await eventPage.generateMetadata({
      params: Promise.resolve({ event_type: 'collabo-cafe', id: 'evt_1' }),
    });
    const occurrenceMeta = await occurrencePage.generateMetadata({
      params: Promise.resolve({
        event_type: 'collabo-cafe',
        id: 'evt_1',
        occurrence_slug: 'shibuya',
      }),
    });

    expect(eventMeta.title as string).not.toContain(siteConfig.name);
    expect(occurrenceMeta.title as string).not.toContain(siteConfig.name);

    // 種別の一覧 (`/{種別}`、2026-11-03 新設) も同じ不変条件。
    const eventTypePage = (await import('@/app/[event_type]/page')) as {
      generateMetadata: (p: unknown) => Promise<{ title?: unknown }>;
    };
    const eventTypeMeta = await eventTypePage.generateMetadata({
      params: Promise.resolve({ event_type: 'collabo-cafe' }),
    });
    expect(eventTypeMeta.title).toBe('コラボカフェ');

    // (b) 見つからない場合の早期 return
    mockGetEventDetail.mockResolvedValue(null);
    mockGetOccurrenceDetail.mockResolvedValue(null);

    const eventNotFound = await eventPage.generateMetadata({
      params: Promise.resolve({ event_type: 'collabo-cafe', id: 'missing' }),
    });
    const occurrenceNotFound = await occurrencePage.generateMetadata({
      params: Promise.resolve({
        event_type: 'collabo-cafe',
        id: 'missing',
        occurrence_slug: 'missing',
      }),
    });

    expect(eventNotFound.title as string).not.toContain(siteConfig.name);
    expect(occurrenceNotFound.title as string).not.toContain(siteConfig.name);
  });
});

/**
 * 🔴 公開のスイッチ (`SITE_INDEXABLE`) を固定する。公開まではサイト全体を noindex にする
 * (one-more-time の ADR-0002。2026-12-06 に、S2 だけだった noindex をサイト全体へ広げた)。
 *
 * ## なぜこのテストが要るか (mutation test で発覚)
 *
 * S2 の noindex を入れた時 (2026-08-25)、`robots` ブロックを削除する変異を入れても
 * **既存テストは全て通ってしまった**。tsc / eslint のどれも捕まえられないので、テストで固定する。
 *
 * ## 何を守るか
 *
 * - 今は公開の前 (`SITE_INDEXABLE = false`)。公開する時は、このテストを意図して書き換える
 * - layout・記事・コンテンツのページが、どれも同じ `noindex, follow` を返す (`follow` は回遊のため残す)
 * - `vercel.json` の `X-Robots-Tag` ヘッダーがスイッチと食い違わない (JSON はコードから値を読めないため)
 */
describe('公開のスイッチ (サイト全体の noindex)', () => {
  it('今は公開の前 (SITE_INDEXABLE = false)', async () => {
    const { SITE_INDEXABLE, SITE_ROBOTS } = await import('@/lib/metadata');

    expect(SITE_INDEXABLE).toBe(false);
    expect(SITE_ROBOTS).toEqual({ index: false, follow: true });
  });

  it('layout・記事・コンテンツのページが、どれも同じ robots を返す', async () => {
    const { SITE_ROBOTS, generateArticleMetadata, generateBasicMetadata, generateContentMetadata } =
      await import('@/lib/metadata');

    expect(generateBasicMetadata().robots).toEqual(SITE_ROBOTS);
    expect(
      generateArticleMetadata({
        title: '記事タイトル',
        description: 'テスト',
        publishedTime: '2026-01-01',
        slug: 'test-article',
      }).robots,
    ).toEqual(SITE_ROBOTS);
    expect(
      generateContentMetadata({ title: '作品から探す', description: 'テスト', path: '/titles' }).robots,
    ).toEqual(SITE_ROBOTS);
  });

  it('vercel.json の X-Robots-Tag がスイッチと揃っている', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { SITE_INDEXABLE } = await import('@/lib/metadata');

    // 他のテストと同じく、このファイルの場所から辿る (jest を実行する場所に左右されない)
    const config = JSON.parse(readFileSync(join(__dirname, '../../../vercel.json'), 'utf8')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    // source を絞らずに集める (別の source に足した X-Robots-Tag も見落とさない)
    const values = config.headers
      .flatMap((h) => h.headers)
      .filter((h) => h.key.toLowerCase() === 'x-robots-tag')
      .map((h) => h.value);

    expect(values).toEqual([SITE_INDEXABLE ? 'index, follow' : 'noindex, follow']);
  });
});
