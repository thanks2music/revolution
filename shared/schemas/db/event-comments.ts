import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { events } from './events';
import { profiles } from './profiles';

/**
 * Schema-SDD 真実源 (DB レイヤ): 企画のコメント (migration 0037)
 *
 * - `event_comments`: 企画へのコメントと、その返信 (1 段だけ)。AI の審査をせず、書いたらすぐ公開する
 * - `event_comment_likes`: いいね。1 コメント 1 会員 1 回。件数は `event_comments.like_count` にトリガが数える
 * - `event_comment_reports`: 通報。未ログインでもできる。異なる会員 3 人の未処理の通報で自動の非表示になる
 *
 * 3 つの表は、どれも関数からしか読み書きしない (RLS を有効にし、policy を置かず、anon / authenticated /
 * service_role から表の権限を外す)。書き込みは公開サイトのサーバーが service role で呼ぶ関数、読み取りは
 * 削除・非表示の本文を伏せて返す関数 (`list_event_comments` など。anon も呼べる)。関数と決まりは 0037 の SQL。
 *
 * 値の一覧と上限は ../event-comment.ts と揃える
 */
export const eventComments = pgTable(
  'event_comments',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    eventId: bigint('event_id', { mode: 'number' })
      .notNull()
      .references(() => events.id, { onDelete: 'restrict' }),
    /** 書いた会員。退会しても行は残し、表示を「退会済みユーザー」にする */
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    /** 返信の時の、返信先のコメント (返信には返信できない。関数が確かめる) */
    parentId: bigint('parent_id', { mode: 'number' }).references(
      (): AnyPgColumn => eventComments.id,
      { onDelete: 'restrict' }
    ),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** 最後に直した時刻 (直していなければ null。画面の「編集済み」) */
    editedAt: timestamp('edited_at', { withTimezone: true }),
    /** 本人が消した時刻 (行は残す。返信があれば置き換えの表示を出す) */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** 非表示にした時刻。本人以外には本文を見せない */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    /** auto = 異なる会員 3 人の通報で自動 / boss = BOSS が管理アプリで */
    hiddenReason: text('hidden_reason'),
    likeCount: integer('like_count').notNull().default(0),
  },
  table => [
    index('event_comments_event_idx').on(table.eventId, table.createdAt),
    index('event_comments_parent_idx').on(table.parentId, table.createdAt),
    index('event_comments_profile_idx').on(table.profileId, table.createdAt),
    check(
      'event_comments_body_chk',
      sql`char_length(${table.body}) <= 300 AND btrim(${table.body}, E' \\t\\n\\r　') <> ''`
    ),
    check(
      'event_comments_hidden_chk',
      sql`(${table.hiddenAt} IS NULL AND ${table.hiddenReason} IS NULL) OR (${table.hiddenAt} IS NOT NULL AND ${table.hiddenReason} IN ('auto', 'boss'))`
    ),
    check('event_comments_like_count_chk', sql`${table.likeCount} >= 0`),
    check(
      'event_comments_parent_chk',
      sql`${table.parentId} IS NULL OR ${table.parentId} <> ${table.id}`
    ),
  ]
).enableRLS();

export const eventCommentLikes = pgTable(
  'event_comment_likes',
  {
    commentId: bigint('comment_id', { mode: 'number' })
      .notNull()
      .references(() => eventComments.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    primaryKey({ columns: [table.commentId, table.profileId] }),
    // 複合 PK の 2 列目は leftmost prefix に当たらないので、会員ごとに引く索引を別に持つ
    index('event_comment_likes_profile_idx').on(table.profileId),
  ]
).enableRLS();

export const eventCommentReports = pgTable(
  'event_comment_reports',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    commentId: bigint('comment_id', { mode: 'number' })
      .notNull()
      .references(() => eventComments.id, { onDelete: 'cascade' }),
    reasonCode: text('reason_code').notNull(),
    /** 通報した会員。未ログインの通報と、退会した会員の通報は null */
    reporterProfileId: uuid('reporter_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    /** 未ログインの通報の端末 (cookie の乱数。口コミの通報と同じ cookie) */
    reporterDeviceId: uuid('reporter_device_id'),
    /**
     * 通報した時のコメントの本文 (migration 0038)。通報の後も本人は直せるので、BOSS は管理画面でこの本文を見て判断する
     * (2026-12-14 BOSS 決定)
     */
    bodyAtReport: text('body_at_report').notNull(),
    status: text('status').notNull().default('open'),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    /** 処理した BOSS の auth.users の ID */
    handledBy: uuid('handled_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('event_comment_reports_open_member_uniq')
      .on(table.commentId, table.reporterProfileId)
      .where(sql`${table.status} = 'open' AND ${table.reporterProfileId} IS NOT NULL`),
    uniqueIndex('event_comment_reports_open_device_uniq')
      .on(table.commentId, table.reporterDeviceId)
      .where(sql`${table.status} = 'open' AND ${table.reporterDeviceId} IS NOT NULL`),
    index('event_comment_reports_comment_idx').on(table.commentId),
    index('event_comment_reports_reporter_profile_idx').on(table.reporterProfileId),
    check(
      'event_comment_reports_reason_code_chk',
      sql`${table.reasonCode} IN ('personal_info', 'abuse', 'spam', 'resale', 'spoiler', 'other')`
    ),
    check(
      'event_comment_reports_reporter_chk',
      sql`${table.reporterProfileId} IS NULL OR ${table.reporterDeviceId} IS NULL`
    ),
    check('event_comment_reports_status_chk', sql`${table.status} IN ('open', 'handled')`),
    check(
      'event_comment_reports_handled_chk',
      sql`(${table.status} = 'open' AND ${table.handledAt} IS NULL AND ${table.handledBy} IS NULL) OR (${table.status} = 'handled' AND ${table.handledAt} IS NOT NULL AND ${table.handledBy} IS NOT NULL)`
    ),
  ]
).enableRLS();

export type EventCommentRow = typeof eventComments.$inferSelect;
