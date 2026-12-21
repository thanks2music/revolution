import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import {
  EVENT_COMMENT_REPORT_REASONS,
  type EventCommentReportReason,
} from '@revolution/schemas/event-comment';

import { isForbidden } from './moderation';
import { sortReasonCounts } from './reports';

/**
 * 企画のコメントの通報の処理 (管理アプリ、migration 0039)。通報の一覧・1 件の取得・処理。
 * 書き方は reports.ts と同じ: BOSS のログインのクライアントで admin の DB の関数を呼ぶ (関数の中でも admin かを確かめる)。
 * コメントには写真が無いので、配信側の同期は無い
 */

/** 非表示の理由。auto = 会員 3 人の通報で自動、boss = BOSS */
export const COMMENT_HIDDEN_REASONS = ['auto', 'boss'] as const;
export type CommentHiddenReason = (typeof COMMENT_HIDDEN_REASONS)[number];
const HiddenReasonSchema = z.enum(COMMENT_HIDDEN_REASONS).nullable();

const ReasonCountsSchema = z.partialRecord(
  z.enum(EVENT_COMMENT_REPORT_REASONS),
  z.number().int().min(1)
);

const QueueRowSchema = z.object({
  comment_id: z.number(),
  event_name: z.string(),
  author_name: z.string().nullable(),
  is_reply: z.boolean(),
  hidden_reason: HiddenReasonSchema,
  report_count: z.number().int().min(1),
  first_reported_at: z.string(),
  reasons: ReasonCountsSchema,
});

export type CommentReportQueueItem = {
  commentId: number;
  eventName: string;
  /** 書いた会員の表示名。退会した会員は null (画面では「退会済みユーザー」) */
  authorName: string | null;
  isReply: boolean;
  /** 非表示の理由。auto = 会員 3 人の通報で自動、boss = BOSS (見た後に届いた通報が残った時)。公開中は null */
  hiddenReason: CommentHiddenReason | null;
  reportCount: number;
  firstReportedAt: string;
  /** 理由ごとの件数 (多い順。同じ数なら理由の並び順) */
  reasons: { code: EventCommentReportReason; count: number }[];
};

export async function listCommentReportQueue(
  adminDb: SupabaseClient
): Promise<{ kind: 'ok'; items: CommentReportQueueItem[] } | { kind: 'forbidden' }> {
  const { data, error } = await adminDb.rpc('admin_list_event_comment_reports');
  if (isForbidden(error)) return { kind: 'forbidden' };
  // 0039 の前の DB (アプリの deploy が migration より先に終わった時) では関数が無い。通報は無いものとして扱う
  if (error?.code === 'PGRST202') return { kind: 'ok', items: [] };
  if (error) throw error;
  const items = z
    .array(QueueRowSchema)
    .parse(data ?? [])
    .map(row => ({
      commentId: row.comment_id,
      eventName: row.event_name,
      authorName: row.author_name,
      isReply: row.is_reply,
      hiddenReason: row.hidden_reason,
      reportCount: row.report_count,
      firstReportedAt: row.first_reported_at,
      reasons: sortReasonCounts(row.reasons, EVENT_COMMENT_REPORT_REASONS),
    }));
  return { kind: 'ok', items };
}

const CommentReportSchema = z.object({
  comment_id: z.number(),
  event_id: z.number(),
  event_name: z.string(),
  category_slug: z.string().nullable(),
  author_name: z.string().nullable(),
  is_reply: z.boolean(),
  body: z.string(),
  edited_at: z.string().nullable(),
  deleted_at: z.string().nullable(),
  hidden_at: z.string().nullable(),
  hidden_reason: HiddenReasonSchema,
  visible_reply_count: z.number().int().min(0),
  open_reports: z.array(
    z.object({
      id: z.number(),
      reason_code: z.enum(EVENT_COMMENT_REPORT_REASONS),
      created_at: z.string(),
      body_at_report: z.string(),
    })
  ),
});

export type CommentReport = {
  commentId: number;
  eventName: string;
  /** 公開サイトの企画のページのパス (`/{種別}/{id}`)。種別が分からなければ null */
  eventPath: string | null;
  /** 書いた会員の表示名。退会した会員は null (画面では「退会済みユーザー」) */
  authorName: string | null;
  isReply: boolean;
  /** 今の本文 (通報の後に本人が直していれば、直した後の本文) */
  body: string;
  /** 本人が最後に直した日時。処理の時に渡し、見た後に直されていたら書かない */
  editedAt: string | null;
  /** 本人が消した日時 (消したコメントは処理しない) */
  deletedAt: string | null;
  hidden: boolean;
  hiddenReason: CommentHiddenReason | null;
  /** 見えている返信の数 (非表示にしても、置き換えの表示の下に出る) */
  visibleReplyCount: number;
  /** 未処理の通報 (古い順)。bodyAtReport = 通報した時の本文 */
  openReports: {
    id: number;
    reasonCode: EventCommentReportReason;
    createdAt: string;
    bodyAtReport: string;
  }[];
  reasons: { code: EventCommentReportReason; count: number }[];
};

export async function getCommentReport(
  adminDb: SupabaseClient,
  commentId: number
): Promise<{ kind: 'ok'; report: CommentReport } | { kind: 'not_found' } | { kind: 'forbidden' }> {
  const { data, error } = await adminDb.rpc('admin_get_event_comment_report', {
    p_comment_id: commentId,
  });
  if (isForbidden(error)) return { kind: 'forbidden' };
  if (error) throw error;
  if (!data) return { kind: 'not_found' };
  const row = CommentReportSchema.parse(data);
  const counts: Partial<Record<EventCommentReportReason, number>> = {};
  for (const report of row.open_reports)
    counts[report.reason_code] = (counts[report.reason_code] ?? 0) + 1;
  return {
    kind: 'ok',
    report: {
      commentId: row.comment_id,
      eventName: row.event_name,
      // 企画の URL の形 (公開サイトは apps/frontend/lib/event/event-url.ts の getEventUrl)
      eventPath: row.category_slug ? `/${row.category_slug}/${row.event_id}` : null,
      authorName: row.author_name,
      isReply: row.is_reply,
      body: row.body,
      editedAt: row.edited_at,
      deletedAt: row.deleted_at,
      hidden: row.hidden_at !== null,
      hiddenReason: row.hidden_reason,
      visibleReplyCount: row.visible_reply_count,
      openReports: row.open_reports.map(report => ({
        id: report.id,
        reasonCode: report.reason_code,
        createdAt: report.created_at,
        bodyAtReport: report.body_at_report,
      })),
      reasons: sortReasonCounts(counts, EVENT_COMMENT_REPORT_REASONS),
    },
  };
}

/** 公開中のコメントは hide / dismiss、自動で非表示になったコメントは restore / keep_hidden */
export const COMMENT_REPORT_OUTCOMES = ['hide', 'dismiss', 'restore', 'keep_hidden'] as const;
export type CommentReportOutcome = (typeof COMMENT_REPORT_OUTCOMES)[number];

const ACTIONS = {
  hidden: 'comment_hidden',
  dismissed: 'comment_dismissed',
  restored: 'comment_restored',
  kept_hidden: 'comment_kept_hidden',
} as const;

export type CommentReportAction = (typeof ACTIONS)[keyof typeof ACTIONS];

const HandlingResultSchema = z.object({
  result: z.enum(['hidden', 'dismissed', 'restored', 'kept_hidden', 'superseded']),
});

export type CommentReportWriteOutcome =
  | { kind: 'applied'; action: CommentReportAction }
  /** 見た後に状態が変わった (本人が直した・消した、自動で非表示になった、ほかの画面で処理した) */
  | { kind: 'superseded' }
  | { kind: 'forbidden' };

/** コメントの通報を処理し、画面で見た最後の通報 (`lastReportId`) までの未処理の通報だけを閉じる */
export async function handleCommentReports(
  adminDb: SupabaseClient,
  input: {
    commentId: number;
    /** 画面で見た未処理の通報のうち、いちばん新しい物の id */
    lastReportId: number;
    outcome: CommentReportOutcome;
    /** 画面で見た時の編集の日時 (getCommentReport の editedAt) */
    seenEditedAt: string | null;
  }
): Promise<CommentReportWriteOutcome> {
  const { data, error } = await adminDb.rpc('admin_handle_event_comment_reports', {
    p_comment_id: input.commentId,
    p_last_report_id: input.lastReportId,
    p_outcome: input.outcome,
    p_seen_edited_at: input.seenEditedAt,
  });
  if (isForbidden(error)) return { kind: 'forbidden' };
  if (error) throw error;
  const { result } = HandlingResultSchema.parse(data);
  if (result === 'superseded') return { kind: 'superseded' };
  return { kind: 'applied', action: ACTIONS[result] };
}
