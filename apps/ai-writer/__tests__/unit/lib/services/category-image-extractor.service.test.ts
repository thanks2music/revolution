import { afterEach, describe, expect, it, jest } from '@jest/globals';

import {
  CategoryImageExtractorService,
  findImagesByAlt,
  narrowUnsortedImages,
} from '@/lib/services/category-image-extractor.service';

// ページの取得は SSRF ガード (DNS で内部アドレスを弾く) を通る。テストではネットワークに出ず、公開アドレスに解決させる
jest.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
}));
import type { ConfigLoaderService } from '@/lib/services/config-loader.service';

/**
 * 下層ページ (menu / goods) からの画像抽出を `global.fetch` の mock で固定する。
 *
 * fixture は heroaca-cafe.ltr-online.com の `/lp/goods` (2026-10-10 取得) の構造を写したもの。
 * Inertia.js のサイトは生 HTML に `<img>` が 1 枚も無く、画像は `data-page` の JSON に入っている。
 */

const IMAGE_CONFIG = {
  max_images_per_category: 5,
  min_image_size: { width: 200, height: 200 },
  // store-url-patterns.yaml の実際の値の一部。`line` はホスト名の ltr-online に部分一致する
  exclude_patterns: ['logo', 'icon', 'line', 'banner'],
  novelty_alt_keywords: ['特典', 'ノベルティ', 'novelty'],
};

const configLoader = {
  loadStoreUrlPatterns: async () => ({ image_extraction: IMAGE_CONFIG }),
} as unknown as ConfigLoaderService;

/** Inertia の root 要素を組み立てる (属性値は JSON をエンティティ escape したもの)。 */
function buildInertiaHtml(page: unknown): string {
  const json = JSON.stringify(page)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!DOCTYPE html><html><body><div id="app" data-page="${json}"></div></body></html>`;
}

const GOODS_IMAGE = 'https://images.ltr-online.com/heroaca-cafe/260825_heroaca_cafe_comp_acrylstand.jpg';

const INERTIA_GOODS_PAGE = buildInertiaHtml({
  component: 'lp/ShowSiteLpContent',
  props: {
    content: {
      body: `<div class="product"><img alt="ミニアクリルスタンド（ランダム7種）" src="${GOODS_IMAGE}"></div>`,
    },
  },
});

const originalFetch = global.fetch;

function mockFetchHtml(html: string): void {
  global.fetch = jest.fn(async () => new Response(html, { status: 200 })) as unknown as typeof global.fetch;
}

describe('CategoryImageExtractorService.extractCategoryImages', () => {
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('Inertia.js の下層ページでも data-page 内の画像を拾う', async () => {
    mockFetchHtml(INERTIA_GOODS_PAGE);
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://heroaca-cafe.ltr-online.com/', null, {
      goods: ['https://heroaca-cafe.ltr-online.com/lp/goods'],
    });

    expect(result.goods).toEqual([GOODS_IMAGE]);
    expect(result.sources.goods).toBe('https://heroaca-cafe.ltr-online.com/lp/goods');
    // HTML 自体は残さず、「描き下ろし」の記載の有無だけを返す
    expect(result.mentionsRedrawnIllustration).toBe(false);
  });

  it('下層ページの本文ブロックに「描き下ろし」があれば mentionsRedrawnIllustration を立てる', async () => {
    mockFetchHtml(
      '<html><body><nav>ナビ</nav><main><h2>グッズ</h2><p>描き下ろしイラストを使用したアクリルスタンド</p><img src="/images/goods-1.jpg"></main></body></html>'
    );
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://example.com/', null, {
      goods: ['https://example.com/goods/'],
    });

    expect(result.mentionsRedrawnIllustration).toBe(true);
    // グッズのページなので、グッズの文脈の語にもなる (切り詰める前の本文で調べる)
    expect(result.redrawnPages).toEqual([{ kind: 'goods', redrawn: { page: '描き下ろし', goods: '描き下ろし' } }]);
  });

  it('グッズ以外の下層ページは、「グッズ」を含む文の語だけをグッズの文脈の語にする', async () => {
    mockFetchHtml(
      '<html><body><main><h2>ノベルティ</h2><p>描き下ろしミニキャラのコースターを配布。</p><img src="/images/novelty-1.jpg"></main></body></html>'
    );
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://example.com/', null, {
      novelty: ['https://example.com/novelty/'],
    });

    expect(result.mentionsRedrawnIllustration).toBe(true);
    expect(result.redrawnPages).toEqual([{ kind: 'novelty', redrawn: { page: '描き下ろし', goods: null } }]);
  });

  it('通常の HTML の下層ページはこれまでどおり <img> から拾う', async () => {
    mockFetchHtml('<html><body><img src="/images/menu-1.jpg"><img src="/images/logo.png"></body></html>');
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://example.com/', null, {
      menu: ['https://example.com/menu/'],
    });

    expect(result.menu).toEqual(['https://example.com/images/menu-1.jpg']);
  });

  it('除外パターンはパスだけに当て、ホスト名 (images.ltr-online.com) では落とさない', async () => {
    mockFetchHtml(
      '<html><body><img src="https://images.ltr-online.com/heroaca-cafe/menu.jpg"><img src="/sns/line.png"></body></html>',
    );
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://heroaca-cafe.ltr-online.com/', null, {
      menu: ['https://heroaca-cafe.ltr-online.com/lp/cafe-menu'],
    });

    expect(result.menu).toEqual(['https://images.ltr-online.com/heroaca-cafe/menu.jpg']);
  });

  it('画像プロキシのクエリに含まれるファイル名にも除外パターンを当てる', async () => {
    mockFetchHtml(
      '<html><body>' +
        '<img src="/_next/image?url=%2Fimages%2Fsns_icon.png&w=640">' +
        '<img src="/_next/image?url=%2Fimages%2Fmenu_01.jpg&w=640">' +
        '</body></html>',
    );
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://example.com/', null, {
      menu: ['https://example.com/menu/'],
    });

    expect(result.menu).toEqual(['https://example.com/_next/image?url=%2Fimages%2Fmenu_01.jpg&w=640']);
  });

  it('クエリのデコードに失敗したら、デコードせずに除外パターンを当てる', async () => {
    // %E0%A4%A は途中で切れた UTF-8 で decodeURIComponent が throw する。エンコードされたままの
    // `%2Fimages%2Flogo.png` には `logo` が部分一致するので除外され、`menu` の方は残る
    mockFetchHtml(
      '<html><body>' +
        '<img src="/_next/image?url=%2Fimages%2Flogo.png&bad=%E0%A4%A">' +
        '<img src="/_next/image?url=%2Fimages%2Fmenu_01.jpg&bad=%E0%A4%A">' +
        '</body></html>',
    );
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://example.com/', null, {
      menu: ['https://example.com/menu/'],
    });

    expect(result.menu).toEqual(['https://example.com/_next/image?url=%2Fimages%2Fmenu_01.jpg&bad=%E0%A4%A']);
  });

  it('http で始まる相対パスも相対パスとして、ページの URL で解決する (ブラウザと同じ)', async () => {
    mockFetchHtml('<html><body><img src="httpdocs/menu.jpg"></body></html>');
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://example.com/', null, {
      menu: ['https://example.com/menu/'],
    });

    expect(result.menu).toEqual(['https://example.com/menu/httpdocs/menu.jpg']);
  });

  it('URL として解釈できない src は飛ばし、他の画像の抽出を止めない', async () => {
    mockFetchHtml('<html><body><img src="https://[cdn.example.com/a.jpg"><img src="/img/menu.jpg"></body></html>');
    const service = new CategoryImageExtractorService(configLoader);

    const result = await service.extractCategoryImages('https://example.com/', null, {
      menu: ['https://example.com/menu/'],
    });

    expect(result.menu).toEqual(['https://example.com/img/menu.jpg']);
  });

  describe('下層ページの本文 (pages) と会場の案内ページ', () => {
    /** URL ごとに返す HTML を切り替える */
    function mockFetchByUrl(pages: Record<string, string>): void {
      global.fetch = jest.fn(async (url: unknown) => {
        const html = pages[String(url)];
        return html === undefined ? new Response('', { status: 404 }) : new Response(html, { status: 200 });
      }) as unknown as typeof global.fetch;
    }

    const TOP = 'https://heroaca-cafe.ltr-online.com/';
    const MENU = 'https://heroaca-cafe.ltr-online.com/lp/cafe-menu';
    const TOKYO = 'https://heroaca-cafe.ltr-online.com/lp/heroaca-cafe-s004';
    const OSAKA = 'https://heroaca-cafe.ltr-online.com/lp/heroaca-cafe-s019';
    const venuePage = (area: string) =>
      `<html><body><header><img src="/img/site-header.jpg" alt="特典"></header><main><h1>${area} INFORMATION</h1><h2>ノベルティ</h2><p>「ホログラムステッカー」を1枚プレゼント!</p><img src="/img/tokutenbanner-${area}.jpg" alt="事前予約者限定カフェ利用特典"><img src="/img/map-${area}.jpg" alt="アクセスマップ"></main></body></html>`;
    const GUIDE = 'https://heroaca-cafe.ltr-online.com/lp/guide';
    const guidePage = '<html><body><main><h1>ご利用ガイド</h1><img src="/img/step_01.png" alt="STEP1"></main></body></html>';

    it('取得した下層ページと会場の案内ページの本文を、種類つきで残す', async () => {
      mockFetchByUrl({
        [MENU]: '<html><body><main><h2>PIZZA</h2><p>【緑谷出久】バジルクリームとルッコラ 各¥2,090(税込)</p></main></body></html>',
        [TOKYO]: venuePage('TOKYO'),
        [OSAKA]: venuePage('OSAKA'),
      });
      const service = new CategoryImageExtractorService(configLoader);

      const result = await service.extractCategoryImages(TOP, null, { menu: [MENU] }, [TOKYO, OSAKA]);

      expect(result.pages.map((page) => [page.kind, page.url])).toEqual([
        ['menu', MENU],
        ['venue', TOKYO],
        ['venue', OSAKA],
      ]);
      expect(result.pages[0].text).toContain('バジルクリームとルッコラ');
      expect(result.pages[1].text).toContain('ホログラムステッカー');
    });

    it('会場のページごとに、本文ブロックの画像のうち代替テキストが特典・ノベルティを示すものを候補として残す (除外パターン banner は当てない。ヘッダーと他の画像は使わない)', async () => {
      mockFetchByUrl({ [GUIDE]: guidePage, [TOKYO]: venuePage('TOKYO'), [OSAKA]: venuePage('OSAKA') });
      const service = new CategoryImageExtractorService(configLoader);

      const result = await service.extractCategoryImages(TOP, null, {}, [GUIDE, TOKYO, OSAKA]);

      expect(result.venueNoveltyImages).toEqual([
        { url: TOKYO, images: ['https://heroaca-cafe.ltr-online.com/img/tokutenbanner-TOKYO.jpg'] },
        { url: OSAKA, images: ['https://heroaca-cafe.ltr-online.com/img/tokutenbanner-OSAKA.jpg'] },
      ]);
      // 候補の画像の代替テキストも残す (配布条件の見出し。本文から品名を当てるのに使う)
      expect(result.imageAlts).toMatchObject({
        'https://heroaca-cafe.ltr-online.com/img/tokutenbanner-TOKYO.jpg': '事前予約者限定カフェ利用特典',
        'https://heroaca-cafe.ltr-online.com/img/tokutenbanner-OSAKA.jpg': '事前予約者限定カフェ利用特典',
      });
    });

    it('下層ページで先に読んだ代替テキストは、会場のページの代替テキストで上書きしない', async () => {
      const shared = 'https://heroaca-cafe.ltr-online.com/img/sticker.jpg';
      mockFetchByUrl({
        [MENU]: `<html><body><main><img src="${shared}" alt="ホログラムステッカー"></main></body></html>`,
        [TOKYO]: `<html><body><main><p>「ホログラムステッカー」をプレゼント</p><img src="${shared}" alt="事前予約者限定カフェ利用特典"></main></body></html>`,
      });
      const service = new CategoryImageExtractorService(configLoader);

      const result = await service.extractCategoryImages(TOP, null, { menu: [MENU] }, [TOKYO]);

      expect(result.imageAlts[shared]).toBe('ホログラムステッカー');
    });

    it('ノベルティの画像を、画像の抽出の段階では会場のページから選ばない (利用ガイドの画像がノベルティに入った不具合の再発防止)', async () => {
      mockFetchByUrl({ [GUIDE]: guidePage, [TOKYO]: venuePage('TOKYO') });
      const service = new CategoryImageExtractorService(configLoader);

      const result = await service.extractCategoryImages(TOP, null, {}, [GUIDE, TOKYO]);

      expect(result.novelty).toEqual([]);
      expect(result.sources.novelty).toBeUndefined();
    });

    it('下層ページが無いサイトでは、トップページへの退避が働く (会場のページは使わない)', async () => {
      mockFetchByUrl({ [TOKYO]: venuePage('TOKYO') });
      const service = new CategoryImageExtractorService(configLoader);
      const topHtml = '<html><body><main>' + [1, 2, 3].map((n) => `<img src="/img/top-${n}.jpg">`).join('') + '</main></body></html>';

      const result = await service.extractCategoryImages(TOP, topHtml, {}, [TOKYO]);

      expect(result.sources.menu).toBe(TOP);
      expect(result.menu).toHaveLength(3);
      expect(result.novelty).toEqual([]);
    });

    it('内部アドレスのページは取得しない (SSRF ガード)', async () => {
      const internal = 'http://169.254.169.254/latest/meta-data';
      mockFetchByUrl({ [internal]: '<html><body><main><p>secret</p></main></body></html>' });
      const service = new CategoryImageExtractorService(configLoader);

      const result = await service.extractCategoryImages('http://169.254.169.254/', null, {}, [internal]);

      expect(result.pages).toEqual([]);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('取得に失敗した会場のページは飛ばし、トップや取得済みのページは読み直さない', async () => {
      mockFetchByUrl({ [MENU]: '<html><body><main><p>メニュー</p></main></body></html>', [OSAKA]: venuePage('OSAKA') });
      const service = new CategoryImageExtractorService(configLoader);

      const result = await service.extractCategoryImages(TOP, null, { menu: [MENU] }, [TOP, `${MENU}/`, TOKYO, OSAKA]);

      expect(result.pages.map((page) => page.url)).toEqual([MENU, OSAKA]);
      // 会場のページは並列に取るので、取得の順は決まらない (結果の pages の順は保つ)
      expect((global.fetch as jest.Mock).mock.calls.map((call) => String(call[0])).sort()).toEqual(
        [MENU, TOKYO, OSAKA].sort()
      );
    });
  });
});

describe('CategoryImageExtractorService.extractCategoryImages (トップページの節から拾う)', () => {
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const TOP = 'https://example.com/event/cafe/top.html';
  const sameLoader = {
    loadStoreUrlPatterns: async () => ({
      image_extraction: {
        ...IMAGE_CONFIG,
        same_page_sections: {
          menu: { attribute_keywords: ['menu'], heading_keywords: ['メニュー'] },
          novelty: { attribute_keywords: ['novelty'], heading_keywords: ['特典'] },
          goods: { attribute_keywords: ['goods'], heading_keywords: ['グッズ'] },
        },
      },
    }),
  } as unknown as ConfigLoaderService;
  /** 1 ページ構成の公式ページ (グッズの 2 枚目は閉じ引用符の無い壊れた src) */
  const RAW_TOP = `<html><body><main>
    <section id="menu"><h2>メニュー</h2><img src="img/food.webp"></section>
    <section id="goods"><h2>グッズ</h2><img src="img/item/01.jpg?0"><a href="img/item/02.jpg?0"><img src="img/item/02.jpg?0></a><B>品名</B><span class="x"></a><img src="img/logo.png"></section>
    <section id="novelty"><h2>特典</h2><img src="img/camp.webp"></section>
  </main></body></html>`;

  it('下層ページが無いとき、圧縮前のトップページの節から、カテゴリごとに画像を拾う (壊れた src は直す。除外パターンは当てる)', async () => {
    const service = new CategoryImageExtractorService(sameLoader);

    const result = await service.extractCategoryImages(TOP, '<main><p>圧縮後</p></main>', {}, [], RAW_TOP);

    expect(result.menu).toEqual(['https://example.com/event/cafe/img/food.webp']);
    expect(result.goods).toEqual([
      'https://example.com/event/cafe/img/item/01.jpg?0',
      'https://example.com/event/cafe/img/item/02.jpg?0',
    ]);
    expect(result.novelty).toEqual(['https://example.com/event/cafe/img/camp.webp']);
    expect(result.sources).toEqual({ menu: TOP, goods: TOP, novelty: TOP });
  });

  it('下層ページから画像を取れたカテゴリは、トップページの節で置き換えない', async () => {
    const MENU = 'https://example.com/event/cafe/menu.html';
    global.fetch = jest.fn(async () => new Response('<html><body><main><img src="/img/sub-menu.jpg"></main></body></html>', { status: 200 })) as unknown as typeof global.fetch;
    const service = new CategoryImageExtractorService(sameLoader);

    const result = await service.extractCategoryImages(TOP, null, { menu: [MENU] }, [], RAW_TOP);

    expect(result.menu).toEqual(['https://example.com/img/sub-menu.jpg']);
    expect(result.sources.menu).toBe(MENU);
    expect(result.goods).toHaveLength(2);
  });

  it('ノベルティは、会場のページに候補があればトップページの節から拾わない (ノベルティ名が読めた会場の画像を後で選ぶ)', async () => {
    const VENUE = 'https://example.com/event/cafe/tokyo.html';
    global.fetch = jest.fn(async () =>
      new Response('<html><body><main><h2>ノベルティ</h2><img src="/img/tokuten.jpg" alt="来店特典"></main></body></html>', { status: 200 })
    ) as unknown as typeof global.fetch;
    const service = new CategoryImageExtractorService(sameLoader);

    const result = await service.extractCategoryImages(TOP, null, {}, [VENUE], RAW_TOP);

    expect(result.novelty).toEqual([]);
    expect(result.venueNoveltyImages).toEqual([{ url: VENUE, images: ['https://example.com/img/tokuten.jpg'] }]);
    expect(result.goods).toHaveLength(2);
  });

  it('圧縮前の HTML が渡されなければ、節からは拾わない (これまでどおり)', async () => {
    const service = new CategoryImageExtractorService(sameLoader);

    const result = await service.extractCategoryImages(TOP, null, {}, []);

    expect(result.all).toEqual([]);
  });
});

describe('CategoryImageExtractorService.extractCategoryImages (本文ブロックの画像を使うサイト)', () => {
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const TOP = 'https://www.example.com/collaboration/event1';
  const loaderWith = (hosts: unknown) =>
    ({
      loadStoreUrlPatterns: async () => ({ image_extraction: IMAGE_CONFIG, main_content_image_hosts: hosts }),
    }) as unknown as ConfigLoaderService;
  /** 見出しの段落と画像が平らに並び、節に分かれていないページ (ヘッダーとフッターの画像は本文ブロックの外) */
  const RAW_TOP = `<html><body>
    <header><img src="/img/site-header.jpg"></header>
    <div class="contents"><article>
      <p>${'イベントの説明。'.repeat(40)}</p>
      <ul class="other-events">
        <li><a href="/collaboration/other"><img src="/img/other-event.jpg"></a></li>
        <li><a href="/collaboration/other2/"><span><img src="/img/other-event2.jpg"></span></a></li>
      </ul>
      <p>■コラボメニュー・ノベルティ</p><p><img src="/img/menu1.jpg"></p>
      <p><a href="/img/menu2.jpg"><img src="/img/plugins/lazy_placeholder.gif" data-src="/img/menu2.jpg"></a></p>
      <p>■コラボグッズ・ノベルティ</p><p><a href="/collaboration/event1/#goods"><img src="/img/goods.jpg"></a></p>
      <p><a href="https://shop.example.net/item/1"><img src="/img/goods-shop.jpg"></a></p>
      <p><a href="javascript:void(0)"><img src="/img/goods-zoom.jpg"></a></p>
    </article></div>
    <footer><img src="/img/site-footer.jpg"></footer>
  </body></html>`;
  const BODY_IMAGES = ['menu1', 'menu2', 'goods', 'goods-shop', 'goods-zoom'].map((name) => `https://www.example.com/img/${name}.jpg`);

  it('一覧にあるホストでは、画像の無いカテゴリすべてに本文ブロックの画像を渡す (見出しの文字では振り分けない。他のページへのリンクの画像は除く)', async () => {
    const service = new CategoryImageExtractorService(loaderWith(['Example.com']));

    const result = await service.extractCategoryImages(TOP, null, {}, [], RAW_TOP);

    expect(result.menu).toEqual(BODY_IMAGES);
    expect(result.goods).toEqual(BODY_IMAGES);
    expect(result.novelty).toEqual(BODY_IMAGES);
    expect(result.sources).toEqual({ menu: TOP, goods: TOP, novelty: TOP });
    expect(result.all).toEqual(BODY_IMAGES);
    expect(result.unsortedCategories).toEqual(['menu', 'novelty', 'goods']);
  });

  it('下層ページから画像を取れたカテゴリは置き換えない', async () => {
    const MENU = 'https://www.example.com/collaboration/event1/menu';
    global.fetch = jest.fn(async () => new Response('<html><body><main><img src="/img/sub-menu.jpg"></main></body></html>', { status: 200 })) as unknown as typeof global.fetch;
    const service = new CategoryImageExtractorService(loaderWith(['www.example.com']));

    const result = await service.extractCategoryImages(TOP, null, { menu: [MENU] }, [], RAW_TOP);

    expect(result.menu).toEqual(['https://www.example.com/img/sub-menu.jpg']);
    expect(result.goods).toEqual(BODY_IMAGES);
    expect(result.unsortedCategories).toEqual(['novelty', 'goods']);
  });

  it('振り分けていないカテゴリには、Vision がそのカテゴリの品目を読んだ画像だけを残す (読んだ画像の無いカテゴリは外す)', async () => {
    const service = new CategoryImageExtractorService(loaderWith(['www.example.com']));
    const [menu1, menu2, goods] = BODY_IMAGES;

    const result = narrowUnsortedImages(await service.extractCategoryImages(TOP, null, {}, [], RAW_TOP), {
      menu: [menu1, menu2],
      goods: [goods, 'https://www.example.com/img/not-on-page.jpg'],
    });

    expect(result.menu).toEqual([menu1, menu2]);
    expect(result.goods).toEqual([goods]);
    expect(result.novelty).toEqual([]);
    expect(result.sources).toEqual({ menu: TOP, goods: TOP });
    expect(result.all).toEqual([menu1, menu2, goods]);
    expect(result).not.toHaveProperty('unsortedCategories');
  });

  it('Vision を呼ばなかった時 (読んだ画像が無い) は、振り分けていないカテゴリの画像を外し、下層ページの画像は残す', async () => {
    const MENU = 'https://www.example.com/collaboration/event1/menu';
    global.fetch = jest.fn(async () => new Response('<html><body><main><img src="/img/sub-menu.jpg"></main></body></html>', { status: 200 })) as unknown as typeof global.fetch;
    const service = new CategoryImageExtractorService(loaderWith(['www.example.com']));

    const result = narrowUnsortedImages(await service.extractCategoryImages(TOP, null, { menu: [MENU] }, [], RAW_TOP), {});

    expect(result.menu).toEqual(['https://www.example.com/img/sub-menu.jpg']);
    expect(result.goods).toEqual([]);
    expect(result.novelty).toEqual([]);
    expect(result.sources).toEqual({ menu: MENU });
    expect(result.all).toEqual(['https://www.example.com/img/sub-menu.jpg']);
    expect(result).not.toHaveProperty('unsortedCategories');
  });

  it.each([
    ['一覧に無いホスト', ['other.example.com']],
    ['一覧が無い', undefined],
    ['一覧が配列でない (YAML の書き損じ)', 'www.example.com'],
  ])('%s なら、本文ブロックの画像を渡さない (これまでどおり)', async (_label, hosts) => {
    const service = new CategoryImageExtractorService(loaderWith(hosts));

    const result = await service.extractCategoryImages(TOP, null, {}, [], RAW_TOP);

    expect(result.all).toEqual([]);
    expect(result).not.toHaveProperty('unsortedCategories');
    expect(narrowUnsortedImages(result, {})).toBe(result);
  });
});

describe('findImagesByAlt', () => {
  it('代替テキストが語を含む画像の絶対 URL を、重複を除いて返す (大文字・小文字は区別しない)', () => {
    const html =
      '<img src="/a.jpg" alt="ドリンク特典"><img src="/a.jpg" alt="ドリンク特典"><img src="/b.jpg" alt="NOVELTY"><img src="/c.jpg" alt="MENU"><img alt="特典">';

    expect(findImagesByAlt(html, 'https://example.com/lp/x', ['特典', 'novelty'])).toEqual({
      images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
      alts: { 'https://example.com/a.jpg': 'ドリンク特典', 'https://example.com/b.jpg': 'NOVELTY' },
    });
  });

  it('data-src も読み、URL として読めない src は飛ばす。width / height の属性では落とさない (短辺は取得後に当てる)', () => {
    const html =
      '<img data-src="/lazy.jpg" alt="特典"><img src="http://[bad" alt="特典"><img src="/icon.png" alt="特典" width="40" height="40"><img src="/big.jpg" alt="特典" width="600" height="600">';

    expect(findImagesByAlt(html, 'https://example.com/', ['特典']).images).toEqual([
      'https://example.com/lazy.jpg',
      'https://example.com/icon.png',
      'https://example.com/big.jpg',
    ]);
  });

  it('遅延読み込みの data: のダミーの src より data-src を使い、data: しか無い画像は飛ばす', () => {
    const html =
      '<img src="data:image/gif;base64,R0lGOD" data-src="/real.jpg" alt="特典"><img src="data:image/png;base64,AAA" alt="特典">';

    expect(findImagesByAlt(html, 'https://example.com/', ['特典']).images).toEqual(['https://example.com/real.jpg']);
  });

  it('語が無ければ何も返さない', () => {
    expect(findImagesByAlt('<img src="/a.jpg" alt="特典">', 'https://example.com/', [])).toEqual({ images: [], alts: {} });
  });
});
