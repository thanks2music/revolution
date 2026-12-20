/**
 * お問い合わせ (/contact) とご要望・不具合の報告 (/feedback) の入力の契約 (one-more-time #288)。
 *
 * DB の表の定義 (drizzle) を読まないファイルにしてある。読むのは Server Action とテスト。ブラウザのフォームは zod を
 * 載せないよう、種別と上限だけを `./site-message-constants` から読む。
 * 種別の値と本文の上限は、DB の CHECK (migration 0037) と二段で固定する。
 */

import { z } from 'zod';

import {
  CONTACT_CATEGORIES,
  FEEDBACK_CATEGORIES,
  SITE_MESSAGE_BODY_MAX_CHARS,
  SITE_MESSAGE_EMAIL_MAX_CHARS,
  SITE_MESSAGE_ERRORS,
  SITE_MESSAGE_URL_MAX_CHARS,
} from './site-message-constants';

export * from './site-message-constants';

const keysOf = <T extends Record<string, string>>(record: T) =>
  Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];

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

/**
 * http(s) の URL だけを受ける (`javascript:` などを通さない)。
 * `https:example.com` のように `//` の無い形は z.url が通すが DB の CHECK (`^https?://`) が断るので、ここでも断る
 */
const webUrl = z
  .string()
  .trim()
  .max(SITE_MESSAGE_URL_MAX_CHARS, SITE_MESSAGE_ERRORS.url)
  .regex(/^https?:\/\//i, SITE_MESSAGE_ERRORS.url)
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
  url: optional(webUrl),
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
