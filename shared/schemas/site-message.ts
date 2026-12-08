/**
 * お問い合わせ (/contact) とご要望・不具合の報告 (/feedback) の入力の契約 (one-more-time #288)。
 *
 * DB の表の定義 (drizzle) を読まないファイルにしてある。フォームの部品 (ブラウザ) と Server Action の両方が読む。
 * 種別の値と本文の上限は、DB の CHECK (migration 0037) と二段で固定する。
 */

import { z } from 'zod';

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

const keysOf = <T extends Record<string, string>>(record: T) =>
  Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];

/** 欄ごとの誤りの文 (one-more-time の drafts §5・§6) */
export const SITE_MESSAGE_ERRORS = {
  category: '種別を選んでください',
  email: 'メールアドレスの形が正しくありません',
  url: 'URL は https:// か http:// で始めてください',
  officialUrl: '公式サイトの URL を入力してください',
  body: '内容を入力してください',
  bodyTooLong: `内容は ${SITE_MESSAGE_BODY_MAX_CHARS.toLocaleString('en-US')} 字までにしてください`,
} as const;

/** 空の文字列は「入力なし」にする (フォームは空の欄も送ってくるため) */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema.optional()
  );

const email = z
  .string()
  .trim()
  .max(SITE_MESSAGE_EMAIL_MAX_CHARS, SITE_MESSAGE_ERRORS.email)
  .pipe(z.email(SITE_MESSAGE_ERRORS.email));

/** http(s) の URL だけを受ける (`javascript:` などを通さない) */
const webUrl = z
  .string()
  .trim()
  .max(SITE_MESSAGE_URL_MAX_CHARS, SITE_MESSAGE_ERRORS.url)
  .pipe(z.url({ protocol: /^https?$/, error: SITE_MESSAGE_ERRORS.url }));

// ブラウザは FormData の改行を CRLF にして送る。入力欄 (maxLength) は改行を 1 字と数えるので、LF にそろえてから数える
const body = z
  .string()
  .transform(value => value.replace(/\r\n?/g, '\n'))
  .pipe(
    z
      .string()
      .trim()
      .min(1, SITE_MESSAGE_ERRORS.body)
      .refine(
        value => Array.from(value).length <= SITE_MESSAGE_BODY_MAX_CHARS,
        SITE_MESSAGE_ERRORS.bodyTooLong
      )
  );

export const ContactMessageSchema = z.object({
  category: z.enum(keysOf(CONTACT_CATEGORIES), SITE_MESSAGE_ERRORS.category),
  email,
  pageUrl: optional(webUrl),
  body,
});
export type ContactMessage = z.infer<typeof ContactMessageSchema>;

export const FeedbackMessageSchema = z
  .object({
    category: z.enum(keysOf(FEEDBACK_CATEGORIES), SITE_MESSAGE_ERRORS.category),
    /** 開催の追加の依頼では公式サイトの URL (必須)、不具合の報告では起きたページの URL (任意)。ほかの種別では捨てる */
    url: optional(webUrl),
    body,
    email: optional(email),
  })
  // 公式サイトの URL が要ることは、ほかの欄の誤りと一緒に返す (transform の後に置くと、ほかの欄に誤りがある時に飛ばされる)
  .check(ctx => {
    const { category, url } = ctx.value as { category?: string; url?: string };
    if (category === 'event_request' && !url) {
      ctx.issues.push({
        code: 'custom',
        input: ctx.value,
        path: ['url'],
        message: SITE_MESSAGE_ERRORS.officialUrl,
      });
    }
  })
  .transform(value =>
    value.category === 'event_request' || value.category === 'bug'
      ? value
      : { ...value, url: undefined }
  );
export type FeedbackMessage = z.infer<typeof FeedbackMessageSchema>;

/** 欄の名前ごとの最初の誤りの文 (フォームの欄の下に出す) */
export function fieldErrorsOf(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '');
    if (key && !(key in result)) result[key] = issue.message;
  }
  return result;
}
