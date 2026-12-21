'use server';

/**
 * BOSS の通報の処理 (one-more-time #168)。非公開にする / 直して公開のままにする / 問題なしにする。
 * プロフィール画像の通報 (#172) は、外す / 問題なしにする。
 * 企画のコメントの通報は、公開中なら 非表示にする / 問題なしにする、自動で非表示なら 公開に戻す / 非表示のままにする。
 *
 * - admin かは Auth のサーバーに聞いて確かめ (getAdminSession)、DB の関数の中でも確かめる (二段)
 * - 書けたら通報の一覧へ戻し、知らせを出す
 * - 書けなかった理由は型で返す: 状態が変わった / 写真が変わった / 公開でなくなった / 保存できなかった
 */
import * as Sentry from '@sentry/nextjs';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import {
  COMMENT_REPORT_OUTCOMES,
  handleCommentReports,
  type CommentReportWriteOutcome,
} from '@revolution/reviews/comment-reports';
import {
  handleImageReports,
  handleReviewReports,
  type ImageReportWriteOutcome,
} from '@revolution/reviews/reports';
import { REVIEW_REPORT_REASONS } from '@revolution/schemas/review';

import { getAdminSession } from '@/lib/auth/admin';
import { moderationDeps } from '@/lib/moderation/deps';
import type { NoticeKind } from '@/lib/moderation/notice';
import { PhotoDecisionsSchema } from '@/lib/moderation/photo-decision';

export type ReportActionResult =
  | { kind: 'superseded' }
  | { kind: 'photos_changed' }
  | { kind: 'not_published' }
  | { kind: 'forbidden' }
  | { kind: 'error' };

const HandleSchema = z
  .object({
    reviewId: z.number().int().positive(),
    submittedAt: z.string().min(1),
    /** 知らせに出す名前 (企画と会場) */
    title: z.string().transform(title => title.slice(0, 200)),
    /** 画面で見た未処理の通報 (これだけを閉じる) */
    reportIds: z.array(z.number().int().positive()).max(500),
    hasSpoiler: z.boolean(),
    photos: PhotoDecisionsSchema,
  })
  .and(
    z.discriminatedUnion('outcome', [
      z.object({
        outcome: z.literal('hide'),
        reasonCode: z.enum(REVIEW_REPORT_REASONS),
        reasonNote: z.string().max(500).nullable(),
      }),
      z.object({ outcome: z.literal('keep') }),
    ])
  );

export async function handleReportsAction(
  input: z.input<typeof HandleSchema>
): Promise<ReportActionResult> {
  const parsed = HandleSchema.safeParse(input);
  if (!parsed.success) return { kind: 'error' };
  const { title, ...rest } = parsed.data;
  let outcome;
  try {
    const deps = await moderationDeps();
    if (!deps) return { kind: 'forbidden' };
    outcome = await handleReviewReports(deps, rest);
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'admin.handleReviewReports' } });
    return { kind: 'error' };
  }
  if (outcome.kind !== 'applied') return outcome;
  // 知らせは DB が記録した処理から決める。redirect は例外で戻るので、try の外で呼ぶ
  const notice: NoticeKind = outcome.action;
  redirect(`/reports?${new URLSearchParams({ notice, title })}`);
}

const HandleImageSchema = z.object({
  profileId: z.uuid(),
  /** 知らせに出す名前 (会員の表示名) */
  name: z.string().transform(name => name.slice(0, 200)),
  /** 画面で見た未処理の通報 (これだけを閉じる) */
  reportIds: z.array(z.number().int().positive()).min(1).max(500),
  outcome: z.enum(['remove', 'dismiss']),
  /** 画面で見た画像のキー (公開中の画像が無ければ null)。見た後に替わっていたら書かない */
  seenKey: z.string().min(1).max(300).nullable(),
});

export type ImageReportActionResult =
  | Exclude<ImageReportWriteOutcome, { kind: 'applied' }>
  | { kind: 'error' };

/** プロフィール画像の通報を処理する (#172)。外すと本人は頭文字に戻り、以後は画像を設定できない */
export async function handleImageReportsAction(
  input: z.input<typeof HandleImageSchema>
): Promise<ImageReportActionResult> {
  const parsed = HandleImageSchema.safeParse(input);
  if (!parsed.success) return { kind: 'error' };
  const { name, ...rest } = parsed.data;
  let outcome;
  try {
    const deps = await moderationDeps();
    if (!deps) return { kind: 'forbidden' };
    outcome = await handleImageReports(deps, rest);
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'admin.handleImageReports' } });
    return { kind: 'error' };
  }
  if (outcome.kind !== 'applied') return outcome;
  const notice: NoticeKind = outcome.action;
  redirect(`/reports?${new URLSearchParams({ notice, title: name })}`);
}

const HandleCommentSchema = z.object({
  commentId: z.number().int().positive(),
  /** 知らせに出す名前 (書いた会員の表示名) */
  name: z.string().transform(name => name.slice(0, 200)),
  /** 画面で見た未処理の通報のうち、いちばん新しい物の id (ここまでを閉じる。未ログインの通報は何件でも付くので、ID を並べない) */
  lastReportId: z.number().int().positive(),
  outcome: z.enum(COMMENT_REPORT_OUTCOMES),
  /** 画面で見た時の編集の日時 (編集されていなければ null)。見た後に直されていたら書かない */
  seenEditedAt: z.string().min(1).max(64).nullable(),
});

export type CommentReportActionResult =
  Exclude<CommentReportWriteOutcome, { kind: 'applied' }> | { kind: 'error' };

/** 企画のコメントの通報を処理する。公開サイトの企画のページは ISR (2 分) で作り直される */
export async function handleCommentReportsAction(
  input: z.input<typeof HandleCommentSchema>
): Promise<CommentReportActionResult> {
  const parsed = HandleCommentSchema.safeParse(input);
  if (!parsed.success) return { kind: 'error' };
  const { name, ...rest } = parsed.data;
  let outcome;
  try {
    // admin かは Auth のサーバーに聞いて確かめ、DB の関数の中でも確かめる。service role は使わない
    const session = await getAdminSession();
    if (!session) return { kind: 'forbidden' };
    outcome = await handleCommentReports(session.supabase, rest);
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'admin.handleCommentReports' } });
    return { kind: 'error' };
  }
  if (outcome.kind !== 'applied') return outcome;
  const notice: NoticeKind = outcome.action;
  redirect(`/reports?${new URLSearchParams({ notice, title: name })}`);
}
