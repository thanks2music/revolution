import { getTitleUrl } from '@/lib/title/title-url';

/**
 * 口コミを書く画面のパス (one-more-time #161・#166)。middleware の保護と、ログインの画面の案内が使う。
 */

/** 口コミを書く開催を選ぶ (7-0) */
export const REVIEW_PICKER_PATH = '/review';

/** 口コミの投稿 `/{種別}/{企画 ID}/{開催の slug}/review`。前方一致では書けないので形で見る */
const REVIEW_SUBMIT_PATH = /^\/[^/]+\/\d+\/[^/]+\/review\/?$/;

export function isReviewSubmitPath(pathname: string): boolean {
  return REVIEW_SUBMIT_PATH.test(pathname);
}

/** 口コミを書くために来た画面か (7-0 か投稿の画面。クエリは見ない) */
export function isReviewWritingPath(path: string): boolean {
  const pathname = path.split(/[?#]/)[0];
  return pathname === REVIEW_PICKER_PATH || isReviewSubmitPath(pathname);
}

/** 口コミの一覧 (新着、⑨ R1、one-more-time #173) */
export const REVIEWS_PATH = '/reviews';

/** 作品の口コミの一覧 (⑨ R2) */
export function getTitleReviewsPath(titleSlug: string): string {
  return `${getTitleUrl(titleSlug)}/reviews`;
}

/** 一覧の 2 ページ目以降 (`?page=N`)。1 ページ目はクエリを付けない (正準の URL を 1 つにする) */
export function withPage(path: string, page: number): string {
  return page <= 1 ? path : `${path}?page=${page}`;
}

/** 口コミを書く開催を選ぶ画面を、言葉で絞った状態で開く (#4 の 0 件の「行った開催を選んで口コミを書く」) */
export function reviewPickerPathFor(query: string): string {
  return `${REVIEW_PICKER_PATH}?q=${encodeURIComponent(query)}`;
}

/**
 * 一覧の `?page=` を読む。無い時は 1。正の整数でなければ null (呼び出し側で 404 にする。
 * `?page=1.0` のような表記ゆれのページを作らない)
 */
export function parsePageParam(raw: string | string[] | undefined): number | null {
  if (raw === undefined) return 1;
  if (typeof raw !== 'string' || !/^[1-9]\d{0,4}$/.test(raw)) return null;
  return Number(raw);
}
