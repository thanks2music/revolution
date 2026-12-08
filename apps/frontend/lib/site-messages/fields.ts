/**
 * フォームとサーバーで揃える欄の名前 (one-more-time #288)。ブラウザの部品と Server Action の両方が読む
 * (`'use server'` のファイルは関数しか export できないため、ここに置く)。
 */

/** 人には見えない欄の名前。値が入っていれば機械の送信とみなす */
export const HONEYPOT_FIELD = 'website';

/** Turnstile のウィジェットがトークンを入れる欄の名前 (ウィジェットの既定) */
export const TURNSTILE_FIELD = 'cf-turnstile-response';
