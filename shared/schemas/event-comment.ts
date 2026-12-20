import { z } from 'zod';

/**
 * 企画のコメントの値の一覧と上限 (migration 0037)。DB の関数・CHECK と二段で固定する。
 *
 * コメントは、行ったかどうかを問わず会員が企画について書く短い文。AI の審査をせず、書いたらすぐ公開する。
 * その代わりの守りが、字数・1 日の件数・連続して投稿できない間隔・通報による自動の非表示の 4 つ。
 *
 * DB の表の定義 (drizzle) を読まないファイルにしてある。ブラウザで動く部品も、ここから値を読む。
 * 上限の値を変える時は、0037 の関数 (`create_event_comment`・`submit_event_comment_report`) も同じ値に
 * 変える。結合テスト (`__tests__/integration/event-comments.test.ts`) が両方の値が同じかを確かめる
 */

/** 本文の上限 (字。サロゲートペアの絵文字も 1 字と数える = DB の char_length と同じ) */
export const EVENT_COMMENT_MAX_CHARS = 300;

/** 1 人が 1 日 (日本時間の 0 時から) に書けるコメントと返信の合計 */
export const EVENT_COMMENT_DAILY_LIMIT = 100;

/** 前の投稿 (コメントか返信) から次を投稿できるまでの秒数 */
export const EVENT_COMMENT_INTERVAL_SECONDS = 30;

/** 異なる会員からこの数の通報 (未処理) が集まったら、自動で非表示にする。未ログインの通報は数えない */
export const EVENT_COMMENT_AUTO_HIDE_REPORTERS = 3;

/**
 * 通報の理由 (Figma の通報のシート `332:1663`)。DB CHECK `event_comment_reports_reason_code_chk` と一致させる。
 * 口コミの通報と同じ意味の物は同じコードにする。コメントにはネタバレの印が無いので、ネタバレは `spoiler`
 */
export const EVENT_COMMENT_REPORT_REASONS = [
  'personal_info',
  'abuse',
  'spam',
  'resale',
  'spoiler',
  'other',
] as const;
export type EventCommentReportReason = (typeof EVENT_COMMENT_REPORT_REASONS)[number];

/** 一覧の並べ方: 新しい順 / いいねが多い順 (同じ数なら新しい順) */
/** 企画のページのコメントの欄のアンカー (公開サイトのジャンプ・ログインの後の戻り先と、管理画面からのリンク) */
export const EVENT_COMMENTS_ANCHOR = 'comments';

export const EVENT_COMMENT_SORTS = ['new', 'likes'] as const;
export type EventCommentSort = (typeof EVENT_COMMENT_SORTS)[number];

/** 一覧の 1 回の件数 (最初と「もっと見る」) */
export const EVENT_COMMENT_PAGE_SIZE = 10;

/** 返信を最初に出す件数 (古い順)。残りは「返信をすべて見る」で開く */
export const EVENT_COMMENT_REPLY_PREVIEW = 2;

/**
 * 本文を整える: NUL 文字を除き、前後の空白 (半角・全角・タブ・改行) を落とす (DB にも整えた形で入れる)。
 * NUL は Postgres の text に入らず、DB のエラーになる (利用者の入力で Sentry に送られてしまう)。
 * trim は全角の空白 (U+3000) も落とし、長さに比例した時間で終わる。空白の連続を正規表現で落とすと、
 * 「文字 + 長い空白 + 文字」で長さの 2 乗の時間がかかる (字数の確認は整えた後なので、長い入力も届く)
 */
export function normalizeEventCommentBody(body: string): string {
  return body.replaceAll('\u0000', '').trim();
}

/** 本文の字数 (コードポイントの数。DB の char_length と同じ) */
export function countEventCommentChars(body: string): number {
  return Array.from(body).length;
}

/** 書く・直す時の本文。整えた後に 1〜300 字 */
export const EventCommentBodySchema = z
  .string()
  .transform(normalizeEventCommentBody)
  .refine(body => body.length > 0, { message: 'コメントを入力してください' })
  .refine(body => countEventCommentChars(body) <= EVENT_COMMENT_MAX_CHARS, {
    message: `${EVENT_COMMENT_MAX_CHARS}字以内にしてください`,
  });
