/**
 * 記事選別が返した公式 URL (`official_urls`) のうち、トップ (`primary_official_url`) と同じサイトの
 * ページを返す (Layer 1)。会場ごとの案内ページ (ヒロアカの `/lp/heroaca-cafe-s004` など) を
 * 下層ページの抽出で読むために使う (2026-10-12)。
 *
 * - 同じサイト = ホスト名が同じ (`www.` の有無は無視)。http(s) の URL だけを扱う (取得するのはページなので)
 * - トップ自身と、同じ URL の重複は除く (末尾の `/` の有無と `#` 以降は同じとみなす)
 * - URL として読めないもの、画像・PDF などページでないものは除く
 *
 * 記事選別の `official_urls` だけでなく、トップページのリンクも渡す (2026-10-12)。記事選別 (LLM) が
 * 会場の案内ページを返さない回があり、ヒロアカでノベルティが記事から消えたため。
 *
 * ただしトップページのリンクは、トップの URL のパスの下にあるページ (子のページ) だけを渡す (`venuePageUrls`、2026-12)。
 * 同じサイトの別のイベントのページを会場のページとして読み、その中身が記事に混ざったため。
 * 記事選別の `official_urls` は、LLM がこのイベントのページとして選んだ物なので、同じサイトならすべて渡す。
 */
import { pageUrlKey } from '@/lib/utils/url';

function hostOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** ページではないリンク (画像・PDF など) */
const NON_PAGE = /\.(?:jpe?g|png|gif|webp|svg|avif|pdf|zip|mp4|mp3)(?:[?#]|$)/i;

export function sameSiteOfficialUrls(primaryUrl: string, officialUrls: readonly string[] | undefined): string[] {
  const host = hostOf(primaryUrl);
  if (!host) return [];
  const seen = new Set([pageUrlKey(primaryUrl)]);
  const result: string[] = [];
  for (const url of officialUrls ?? []) {
    const key = pageUrlKey(url);
    if (hostOf(url) !== host || seen.has(key) || NON_PAGE.test(url)) continue;
    seen.add(key);
    result.push(url.replace(/#.*$/, ''));
  }
  return result;
}

/** 親のフォルダを置き場所とみなすファイル名 (`index.html`・`top.html` など、フォルダの入口のファイル) */
const INDEX_FILE = /^(?:index|default|top|home)\.[a-z0-9]+$/i;

/**
 * トップの URL の置き場所 (末尾が `/` のパス)。最後の区切りが `index.html` のようなファイルなら、その親。
 * それ以外のファイル (`/news/1234.html`) は、同じフォルダに別のイベントのページが並ぶので、拡張子を除いた名前の下にする
 */
function directoryOf(pathname: string): string {
  if (pathname.endsWith('/')) return pathname;
  const slash = pathname.lastIndexOf('/');
  const lastSegment = pathname.slice(slash + 1);
  if (INDEX_FILE.test(lastSegment)) return pathname.slice(0, slash + 1);
  const dot = lastSegment.lastIndexOf('.');
  return dot > 0 ? `${pathname.slice(0, slash + 1 + dot)}/` : `${pathname}/`;
}

const withSlash = (pathname: string) => (pathname.endsWith('/') ? pathname : `${pathname}/`);

/** トップと同じパスで、トップのクエリをすべて含み、それ以外のクエリが付いたページ (`?shop=osaka` など) */
function isQueryVariant(top: URL, link: URL): boolean {
  if (withSlash(top.pathname) !== withSlash(link.pathname) || link.search === top.search || !link.search) return false;
  return [...top.searchParams].every(([key, value]) => link.searchParams.getAll(key).includes(value));
}

/**
 * `url` が、トップ (`primaryUrl`) と同じサイトで、トップのパスの下にあるページか。パスは区切り (`/`) の単位で比べる
 * (`/event/123` の下に `/event/1234` は入らない)。トップ自身は含めない。トップがサイトの先頭なら、同じサイトのページはすべて子。
 * 同じパスでクエリだけが違うページも子とみなす。トップがクエリで区別されるページ (`/?p=123`) なら、子はそれだけ
 * (同じパスに別のイベントが並ぶため)。並びのページ (`/lp/a-cafe` に対する `/lp/a-cafe-s004`) は、同じフォルダの
 * 別のイベントと見分けられないので含めない (記事選別が返せば読む)
 */
export function isChildPage(primaryUrl: string, url: string): boolean {
  const host = hostOf(primaryUrl);
  if (!host || hostOf(url) !== host) return false;
  const top = new URL(primaryUrl);
  const link = new URL(url);
  if (isQueryVariant(top, link)) return true;
  if (top.search) return false;
  const dir = directoryOf(top.pathname);
  const path = withSlash(link.pathname);
  return path !== dir && path.startsWith(dir);
}

/** パスの親のフォルダ (末尾の `/` を除いてから、最後の区切りまで) */
const parentFolderOf = (pathname: string): string => {
  const path = pathname.replace(/\/+$/, '');
  return path.slice(0, path.lastIndexOf('/') + 1);
};

/**
 * `url` が、トップと同じサイトで、トップの置き場所 (`directoryOf`) と同じフォルダに並ぶ別のページ (`sibling`) か、
 * その下のページ (`under-sibling`) か。どちらでもなければ null
 * (`/collabo/a-cafe` に対する `/collabo/a-cafe-umi` と `/collabo/a-cafe-umi/menu`)。イベントの一覧のフォルダに並ぶ、
 * 別のイベントのページのことが多い。トップ自身・トップの下のページ (`isChildPage`)・サイトの先頭のフォルダに並ぶページ
 * (`/menu` など、サイトの節) は含めない。並びのページは、同じイベントの会場別のページ (`/lp/a-cafe-s004`) のこともあるが、
 * URL だけでは別のイベントと見分けられない (`isChildPage` と同じ割り切り。記事選別が返せば会場のページとして読む)。
 * 下層ページの検出では、並びのページの下はどの判定にも使わない。並びのページ自身は AI には渡さない
 * (名前に menu などを持つ並び `/lp/a-cafe-menu` は、このイベントの下層ページのことが多いので、キーワードの判定には使う)
 */
export function siblingKind(primaryUrl: string, url: string): 'sibling' | 'under-sibling' | null {
  const rest = siblingFolderRest(primaryUrl, url);
  if (rest === null) return null;
  // 並びのページの下のページ (`/collabo/a-cafe-umi/menu`) は、別のイベントの下層ページ
  return rest.includes('/') ? 'under-sibling' : 'sibling';
}

/** 並びのページなら、トップの親のフォルダから先のパス (末尾の `/` を除く)。並びでなければ null */
function siblingFolderRest(primaryUrl: string, url: string): string | null {
  const host = hostOf(primaryUrl);
  if (!host || hostOf(url) !== host || isChildPage(primaryUrl, url)) return null;
  const top = new URL(primaryUrl);
  // クエリで区別されるトップ (`/event/detail.php?id=1`) は、同じフォルダにそのイベントのページも並ぶので比べない (isChildPage と同じ)
  if (top.search) return null;
  const path = withSlash(new URL(url).pathname);
  const dir = directoryOf(top.pathname);
  const folder = parentFolderOf(dir);
  if (folder.length <= 1 || path === withSlash(top.pathname) || path === dir || !path.startsWith(folder)) return null;
  return path.slice(folder.length).replace(/\/+$/, '');
}

/**
 * 会場の案内ページとして読む URL。記事選別の公式 URL (同じサイトならすべて) を先に、トップページのリンクのうち
 * トップの下にあるページを後に並べる (重複・トップ自身・ページでない物は `sameSiteOfficialUrls` が除く)
 */
export function venuePageUrls(
  primaryUrl: string,
  officialUrls: readonly string[] | undefined,
  topPageLinks: readonly string[]
): string[] {
  return sameSiteOfficialUrls(primaryUrl, [
    ...(officialUrls ?? []),
    ...topPageLinks.filter((link) => isChildPage(primaryUrl, link)),
  ]);
}
