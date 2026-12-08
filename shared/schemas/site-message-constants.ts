/**
 * お問い合わせとご要望・不具合の報告の、種別・上限・誤りの文 (one-more-time #288)。
 *
 * zod を読まないファイルにしてある。ブラウザのフォームが読むのはこちらだけにし、zod を bundle に載せない
 * (入力の検査はサーバーで行う)。スキーマは `./site-message` にある。
 */

/** 本文の上限 (字)。DB の CHECK と二段で固定する */
export const SITE_MESSAGE_BODY_MAX_CHARS = 2000;

/** メールアドレスと URL の上限 (字)。DB の CHECK と二段で固定する */
export const SITE_MESSAGE_EMAIL_MAX_CHARS = 254;
export const SITE_MESSAGE_URL_MAX_CHARS = 2000;

/** お問い合わせの種別。並びは画面の並び */
export const CONTACT_CATEGORIES = {
  listing: '掲載内容の訂正・削除 (主催者・権利者の方)',
  review: '口コミについて',
  privacy: '個人情報について (開示・訂正・削除の請求)',
  account: 'アカウントについて (ログインできない など)',
  press: '取材・提携',
  other: 'その他',
} as const;
export type ContactCategory = keyof typeof CONTACT_CATEGORIES;

/** ご要望・不具合の報告の種別。並びは画面の並び */
export const FEEDBACK_CATEGORIES = {
  feature: '機能のご要望',
  bug: '不具合の報告',
  event_request: '開催の追加の依頼',
  correction: '情報の誤り',
} as const;
export type FeedbackCategory = keyof typeof FEEDBACK_CATEGORIES;

/** 欄ごとの誤りの文 (one-more-time の drafts §5・§6) */
export const SITE_MESSAGE_ERRORS = {
  category: '種別を選んでください',
  email: 'メールアドレスの形が正しくありません',
  url: 'URL は https:// か http:// で始めてください',
  officialUrl: '公式サイトの URL を入力してください',
  body: '内容を入力してください',
  bodyTooLong: `内容は ${SITE_MESSAGE_BODY_MAX_CHARS.toLocaleString('en-US')} 字までにしてください`,
} as const;
