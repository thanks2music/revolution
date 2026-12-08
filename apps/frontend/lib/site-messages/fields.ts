/**
 * フォームとサーバーで揃える欄の名前 (one-more-time #288)。ブラウザの部品と Server Action の両方が読む
 * (`'use server'` のファイルは関数しか export できないため、ここに置く)。
 */

/**
 * 人には見えない欄の名前。値が入っていれば機械の送信とみなす。ブラウザの自動入力が埋める名前 (website・url・name など) は
 * 避ける (埋められると、本物の送信が「受け付けたふり」で捨てられる)
 */
export const HONEYPOT_FIELD = 'hp_check';

/** Turnstile のウィジェットがトークンを入れる欄の名前 (ウィジェットの既定) */
export const TURNSTILE_FIELD = 'cf-turnstile-response';
