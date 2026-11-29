/**
 * 検索の定数 (one-more-time #427)。ヘッダー (全ページの client bundle に入る) からも読むので、
 * ほかのモジュールを import しない小さなモジュールに分けている
 */

export const SEARCH_PATH = '/search';

/** 検索の語の長さの上限。入力欄の maxLength も同じ値を使う */
export const MAX_SEARCH_QUERY_LENGTH = 50;
