import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { profiles } from './profiles';

/**
 * Schema-SDD 真実源 (DB レイヤ): public.site_messages (0037、one-more-time #288)
 *
 * お問い合わせ (/contact) とご要望・不具合の報告 (/feedback) で送られた内容。ログインしていなくても送れる。
 * - 書き込みは公開サイトのサーバーが service role で呼ぶ関数 `submit_site_message` だけ。anon / authenticated には
 *   表も関数も渡さない (未ログインの送信を受けるため anon に INSERT を与えると、サーバーを通らない書き込みを止められない)。
 *   読み書きは関数だけなので、RLS を有効にし policy は置かない
 * - 同じ送り手からの送信は、IP アドレスの HMAC (`ip_hash`) で数えて、フォームごとに 1 時間に 5 件まで (関数が数える)。
 *   IP アドレスそのものは持たない
 * - 管理画面の一覧は作らない。新しく入った物は Slack で知らせる (お問い合わせは要対応、ご要望はお知らせ)
 *
 * 種別の値と上限は ../site-message.ts の CONTACT_CATEGORIES / FEEDBACK_CATEGORIES / SITE_MESSAGE_*_MAX_CHARS と揃える
 */
export const siteMessages = pgTable(
  'site_messages',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /** contact = お問い合わせ / feedback = ご要望・不具合の報告 */
    kind: text('kind').notNull(),
    category: text('category').notNull(),
    /** 返信先。お問い合わせは必須、ご要望は任意 */
    email: text('email'),
    /** お問い合わせ: 該当するページ / 開催の追加の依頼: 公式サイト / 不具合の報告: 起きたページ */
    url: text('url'),
    body: text('body').notNull(),
    /** 送った時にログインしていた会員。退会すると null になり、送った内容は残す */
    profileId: uuid('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
    /** 不具合の報告にだけ添えるブラウザと端末の種類 */
    userAgent: text('user_agent'),
    /** 送り手の IP アドレスの HMAC-SHA256 (16 進)。回数を数えるためだけに使う */
    ipHash: text('ip_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    index('site_messages_ip_hash_created_at_idx').on(table.ipHash, table.createdAt),
    index('site_messages_profile_idx').on(table.profileId),
    check('site_messages_kind_chk', sql`${table.kind} IN ('contact', 'feedback')`),
    check(
      'site_messages_category_chk',
      sql`(${table.kind} = 'contact' AND ${table.category} IN ('listing', 'review', 'privacy', 'account', 'press', 'other')) OR (${table.kind} = 'feedback' AND ${table.category} IN ('feature', 'bug', 'event_request', 'correction'))`
    ),
    check(
      'site_messages_email_chk',
      sql`(${table.kind} = 'feedback' OR ${table.email} IS NOT NULL) AND (${table.email} IS NULL OR char_length(${table.email}) BETWEEN 3 AND 254)`
    ),
    check(
      'site_messages_url_chk',
      sql`(${table.url} IS NULL OR (char_length(${table.url}) <= 2000 AND ${table.url} ~* '^https?://')) AND (${table.kind} <> 'feedback' OR ${table.category} <> 'event_request' OR ${table.url} IS NOT NULL)`
    ),
    check('site_messages_body_chk', sql`char_length(${table.body}) BETWEEN 1 AND 2000`),
    check(
      'site_messages_user_agent_chk',
      sql`${table.userAgent} IS NULL OR (${table.kind} = 'feedback' AND ${table.category} = 'bug' AND char_length(${table.userAgent}) <= 500)`
    ),
    check('site_messages_ip_hash_chk', sql`${table.ipHash} ~ '^[0-9a-f]{64}$'`),
  ]
).enableRLS();
