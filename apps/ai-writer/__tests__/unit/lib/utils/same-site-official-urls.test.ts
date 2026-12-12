import { isChildPage, sameSiteOfficialUrls, siblingKind, venuePageUrls } from '@/lib/utils/same-site-official-urls';

const isSiblingPage = (top: string, url: string) => siblingKind(top, url) !== null;
const isUnderSiblingPage = (top: string, url: string) => siblingKind(top, url) === 'under-sibling';

/**
 * Layer 1: 記事選別の公式 URL のうち、トップと同じサイトのページ (会場の案内ページ) を選ぶ。
 */
describe('sameSiteOfficialUrls', () => {
  const TOP = 'https://heroaca-cafe.ltr-online.com/';

  it('トップと同じホストのページだけを返し、トップ自身と重複は除く', () => {
    expect(
      sameSiteOfficialUrls(TOP, [
        'https://heroaca-cafe.ltr-online.com',
        'https://heroaca-cafe.ltr-online.com/lp/heroaca-cafe-s004',
        'https://heroaca-cafe.ltr-online.com/lp/heroaca-cafe-s004/',
        'https://x.com/boxcafe_space',
        'https://heroaca-cafe.ltr-online.com/lp/heroaca-cafe-s019',
      ])
    ).toEqual([
      'https://heroaca-cafe.ltr-online.com/lp/heroaca-cafe-s004',
      'https://heroaca-cafe.ltr-online.com/lp/heroaca-cafe-s019',
    ]);
  });

  it('www. の有無は同じサイトとみなす。URL として読めないものは除く', () => {
    expect(
      sameSiteOfficialUrls('https://www.example.com/cafe/', ['https://example.com/cafe/osaka', 'not a url'])
    ).toEqual(['https://example.com/cafe/osaka']);
  });

  it('# 以降は外して同じページとみなし、画像・PDF などページでないリンクは除く', () => {
    expect(
      sameSiteOfficialUrls(TOP, [
        'https://heroaca-cafe.ltr-online.com/lp/goods#top',
        'https://heroaca-cafe.ltr-online.com/lp/goods',
        'https://heroaca-cafe.ltr-online.com/images/menu.jpg',
        'https://heroaca-cafe.ltr-online.com/guide.pdf?v=2',
      ])
    ).toEqual(['https://heroaca-cafe.ltr-online.com/lp/goods']);
  });

  it('http(s) 以外の URL は、ホスト名が同じでも返さない', () => {
    expect(
      sameSiteOfficialUrls(TOP, [
        'ftp://heroaca-cafe.ltr-online.com/lp/a',
        'ws://heroaca-cafe.ltr-online.com/lp/b',
        'http://heroaca-cafe.ltr-online.com/lp/c',
      ])
    ).toEqual(['http://heroaca-cafe.ltr-online.com/lp/c']);
  });

  it('公式 URL が無ければ空', () => {
    expect(sameSiteOfficialUrls(TOP, undefined)).toEqual([]);
  });
});

/**
 * Layer 1: トップページのリンクのうち、トップの URL のパスの下にあるページ (このイベントのページ) だけを選ぶ。
 * 同じサイトの別のイベントのページを会場のページとして読み、その中身が記事に混ざったため (2026-12)。
 */
describe('isChildPage', () => {
  it('トップのパスの下にあるページだけを true にする (パスの区切りで比べる)', () => {
    const top = 'https://example.com/collabo/work-a-cafe/';
    expect(isChildPage(top, 'https://example.com/collabo/work-a-cafe/osaka')).toBe(true);
    expect(isChildPage(top, 'https://www.example.com/collabo/work-a-cafe/menu/')).toBe(true);
    expect(isChildPage(top, 'https://example.com/collabo/work-b-cafe/')).toBe(false);
    expect(isChildPage(top, 'https://example.com/collabo/work-a-cafe-2/')).toBe(false);
    expect(isChildPage(top, 'https://example.com/')).toBe(false);
    expect(isChildPage(top, 'https://other.example.org/collabo/work-a-cafe/osaka')).toBe(false);
  });

  it('トップの末尾に / が無くても、その下のページを子とみなす', () => {
    expect(isChildPage('https://example.com/event/123', 'https://example.com/event/123/goods')).toBe(true);
    expect(isChildPage('https://example.com/event/123', 'https://example.com/event/124')).toBe(false);
    expect(isChildPage('https://example.com/event/123', 'https://example.com/event/1234')).toBe(false);
  });

  it('トップがファイル (index.html など) なら、その置き場所の下を子とみなす', () => {
    const top = 'https://example.com/cafe/work-a/index.html';
    expect(isChildPage(top, 'https://example.com/cafe/work-a/goods.html')).toBe(true);
    expect(isChildPage(top, 'https://example.com/cafe/work-b/index.html')).toBe(false);
  });

  it('トップが index 以外のファイルなら、同じフォルダの別のファイルは子にせず、拡張子を除いた名前の下だけを子とみなす', () => {
    const top = 'https://example.com/news/1234.html';
    expect(isChildPage(top, 'https://example.com/news/1240.html')).toBe(false);
    expect(isChildPage(top, 'https://example.com/news/1234/goods.html')).toBe(true);
  });

  it('同じパスでクエリだけが違うページは子とみなす', () => {
    expect(isChildPage('https://example.com/event/123/', 'https://example.com/event/123/?shop=osaka')).toBe(true);
    expect(isChildPage('https://example.com/event/123/', 'https://example.com/event/123/')).toBe(false);
  });

  it('トップがクエリで区別されるページなら、トップのクエリを含む同じパスのページだけを子とみなす', () => {
    const top = 'https://example.com/?p=123';
    expect(isChildPage(top, 'https://example.com/?p=124')).toBe(false);
    expect(isChildPage(top, 'https://example.com/osaka/')).toBe(false);
    expect(isChildPage(top, 'https://example.com/?p=123&shop=osaka')).toBe(true);
  });

  it('並びのページ (トップの名前で始まる同じフォルダのページ) は子にしない', () => {
    expect(isChildPage('https://example.com/lp/work-cafe', 'https://example.com/lp/work-cafe-s004')).toBe(false);
  });

  it('トップがサイトの先頭なら、同じサイトのページはすべて子', () => {
    expect(isChildPage('https://cafe.example.com/', 'https://cafe.example.com/lp/venue-01')).toBe(true);
  });

  it('URL として読めなければ false', () => {
    expect(isChildPage('https://example.com/a/', 'not a url')).toBe(false);
    expect(isChildPage('not a url', 'https://example.com/a/b')).toBe(false);
  });
});

/**
 * Layer 1: 下層ページを AI に選ばせる時に渡さない、トップと同じフォルダに並ぶ別のページ (別のイベントのことが多い)。
 * 同じ作品の別のイベントのページをメニューのページとして読み、その中身が記事に混ざったため (2026-12)。
 */
describe('siblingKind (並びのページとその下)', () => {
  it('トップと同じフォルダに並ぶ別のページと、その下のページを true にする', () => {
    const top = 'https://www.example.com/collabo/work-a3';
    expect(isSiblingPage(top, 'https://www.example.com/collabo/work-a-sea')).toBe(true);
    expect(isSiblingPage(top, 'https://example.com/collabo/work-b/')).toBe(true);
    expect(isSiblingPage(top, 'https://www.example.com/collabo/work-a-sea/menu')).toBe(true);
    expect(isSiblingPage(top, 'https://www.example.com/collabo/work-b/index.html')).toBe(true);
  });

  it('トップ自身・トップの下のページ・ほかのフォルダ・ほかのサイトは含めない', () => {
    const top = 'https://www.example.com/collabo/work-a3';
    expect(isSiblingPage(top, 'https://www.example.com/collabo/work-a3')).toBe(false);
    expect(isSiblingPage(top, 'https://www.example.com/collabo/work-a3/')).toBe(false);
    expect(isSiblingPage(top, 'https://www.example.com/collabo/work-a3/menu')).toBe(false);
    expect(isSiblingPage(top, 'https://www.example.com/shop/store-1/')).toBe(false);
    expect(isSiblingPage(top, 'https://other.example.org/collabo/work-a-sea')).toBe(false);
  });

  it('トップが top.html・home.html なら、index.html と同じくそのフォルダを置き場所にする', () => {
    const top = 'https://example.com/abc/top.html';
    expect(isSiblingPage(top, 'https://example.com/abc/special.html')).toBe(false);
    expect(isChildPage(top, 'https://example.com/abc/special.html')).toBe(true);
    expect(isSiblingPage('https://example.com/cafe/abc/home.html', 'https://example.com/cafe/def/')).toBe(true);
  });

  it('トップが index.html なら、その置き場所のフォルダで比べる', () => {
    const top = 'https://example.com/collabo/work-a3/index.html';
    expect(isSiblingPage(top, 'https://example.com/collabo/work-b/')).toBe(true);
    expect(isSiblingPage(top, 'https://example.com/collabo/work-b/index.html')).toBe(true);
    expect(isSiblingPage(top, 'https://example.com/collabo/work-a3/goods.html')).toBe(false);
  });

  it('トップが index 以外のファイルなら、同じフォルダの別のファイルを並びとみなし、トップ自身は含めない', () => {
    const top = 'https://example.com/news/1234.html';
    expect(isSiblingPage(top, 'https://example.com/news/1240.html')).toBe(true);
    expect(isSiblingPage(top, 'https://example.com/news/1234.html')).toBe(false);
    expect(isSiblingPage(top, 'https://example.com/news/1234/goods.html')).toBe(false);
  });

  it('サイトの先頭のフォルダに並ぶページ (サイトの節) と、クエリで区別されるトップは比べない', () => {
    expect(isSiblingPage('https://example.com/cafe', 'https://example.com/menu')).toBe(false);
    expect(isSiblingPage('https://example.com/?p=123', 'https://example.com/menu')).toBe(false);
    expect(isSiblingPage('https://example.com/event?id=1', 'https://example.com/other')).toBe(false);
    expect(isSiblingPage('https://example.com/event/detail.php?id=12', 'https://example.com/event/goods_list.php')).toBe(false);
  });
});

describe('siblingKind (並びのページの下)', () => {
  it('並びのページの下のページだけを true にする (並びのページ自身は含めない)', () => {
    const top = 'https://www.example.com/collabo/work-a3';
    expect(isUnderSiblingPage(top, 'https://www.example.com/collabo/work-a-sea/item')).toBe(true);
    expect(isUnderSiblingPage(top, 'https://www.example.com/collabo/work-b/index.html')).toBe(true);
    expect(isUnderSiblingPage(top, 'https://www.example.com/collabo/work-a-sea')).toBe(false);
    expect(isUnderSiblingPage(top, 'https://www.example.com/collabo/work-a3-menu/')).toBe(false);
    expect(isUnderSiblingPage(top, 'https://www.example.com/collabo/work-a3/menu')).toBe(false);
    expect(isUnderSiblingPage(top, 'https://www.example.com/shop/store-1/item')).toBe(false);
  });
});

describe('venuePageUrls', () => {
  const TOP_A = 'https://example.com/collabo/work-a-cafe/';

  it('記事選別の公式 URL は同じサイトならすべて、トップのリンクはトップの下のページだけを返す', () => {
    expect(
      venuePageUrls(
        TOP_A,
        ['https://example.com/news/work-a-cafe-venues'],
        [
          'https://example.com/collabo/work-a-cafe/osaka',
          'https://example.com/collabo/work-b-cafe/',
          'https://example.com/guide',
          'https://example.com/news/work-a-cafe-venues',
        ]
      )
    ).toEqual(['https://example.com/news/work-a-cafe-venues', 'https://example.com/collabo/work-a-cafe/osaka']);
  });

  it('トップがサイトの先頭なら、トップのリンクのうち同じサイトのページをすべて返す (イベントごとのサイト)', () => {
    expect(
      venuePageUrls('https://cafe.example.com/', undefined, [
        'https://cafe.example.com/lp/venue-01',
        'https://cafe.example.com/lp/venue-02',
      ])
    ).toEqual(['https://cafe.example.com/lp/venue-01', 'https://cafe.example.com/lp/venue-02']);
  });
});
