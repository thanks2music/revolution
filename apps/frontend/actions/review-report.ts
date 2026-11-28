'use server';

/**
 * 口コミと、その投稿者のプロフィール画像の通報 (S4 / one-more-time #168・#172)。
 *
 * - ログインしていなくても通報できる。通報した人は、会員なら profiles.id、未ログインなら端末の cookie の乱数
 *   (無ければここで作る)。同じ人から同じ口コミへの未処理の通報は DB が 1 件にまとめる。IP は持たない
 * - 書き込みはこのサーバーだけ。service role で `submit_review_report` / `submit_profile_image_report` を呼ぶ
 *   (anon には表も関数も渡さない)。画像の通報も口コミの ID で受ける (公開サイトに会員の ID を出さないため)
 * - 通報は AI を通さない。BOSS が管理アプリで処理する。新しく入った通報は Slack の要対応で知らせる (#169)
 * - 開催のページは ISR のまま。cookie はこの Server Action の中でだけ読み書きする
 *
 * throw せず型付きの結果を返す。公開中でない口コミ・不正な理由は利用者の操作なので Sentry に送らない。
 */

import { randomUUID } from 'node:crypto';

import * as Sentry from '@sentry/nextjs';
import { cookies } from 'next/headers';
import { after } from 'next/server';
import { z } from 'zod';

import { getCurrentMember } from '@/lib/auth/member';
import { getReviewNotifier } from '@/lib/reviews/notifier';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  notifyAboutReview,
  type ReviewNotification,
  type ReviewSummary,
} from '@revolution/reviews/notifications';
import {
  PROFILE_IMAGE_REPORT_REASONS,
  REVIEW_REPORT_REASONS,
} from '@revolution/schemas/review-constants';

/** 未ログインの通報の端末の印。乱数だけで、ほかの情報は持たない */
const REPORTER_DEVICE_COOKIE = 'review_reporter';
const DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

const ReviewIdSchema = z.number().int().positive();

export type ReportReviewResult = { ok: true } | { ok: false; error: string };

const FAILED = '送れませんでした。時間をおいて、もう一度お試しください';

/** 公開中の口コミを通報する。同じ人が何度送っても結果は同じ (受け付けました) */
export async function reportReview(
  reviewId: number,
  reasonCode: string
): Promise<ReportReviewResult> {
  const reason = z.enum(REVIEW_REPORT_REASONS).safeParse(reasonCode);
  if (!ReviewIdSchema.safeParse(reviewId).success || !reason.success) {
    return { ok: false, error: '通報の理由を選んでください' };
  }
  return submitReport({
    action: 'reportReview',
    fn: 'submit_review_report',
    reviewId,
    reasonCode: reason.data,
    notFound: 'この口コミは通報できません (公開をやめたか、消された可能性があります)',
    notification: review => ({ type: 'review_reported', review, reasonCode: reason.data }),
  });
}

/**
 * 公開中の口コミの投稿者のプロフィール画像を通報する (#172)。画像が公開中でない (外した・審査中・替えている途中)
 * 時は受けない。同じ人が何度送っても結果は同じ (受け付けました)
 */
export async function reportProfileImage(
  reviewId: number,
  reasonCode: string
): Promise<ReportReviewResult> {
  const reason = z.enum(PROFILE_IMAGE_REPORT_REASONS).safeParse(reasonCode);
  if (!ReviewIdSchema.safeParse(reviewId).success || !reason.success) {
    return { ok: false, error: '通報の理由を選んでください' };
  }
  return submitReport({
    action: 'reportProfileImage',
    fn: 'submit_profile_image_report',
    reviewId,
    reasonCode: reason.data,
    notFound: 'この画像は通報できません (表示をやめたか、替えられた可能性があります)',
    notification: review => ({ type: 'profile_image_reported', review, reasonCode: reason.data }),
  });
}

/** 通報を DB に書き、新しく入った通報だけ Slack の要対応で BOSS に知らせる (重なった通報は知らせない。#169) */
async function submitReport(input: {
  action: string;
  fn: 'submit_review_report' | 'submit_profile_image_report';
  reviewId: number;
  reasonCode: string;
  notFound: string;
  notification: (review: ReviewSummary) => ReviewNotification;
}): Promise<ReportReviewResult> {
  try {
    const db = createAdminClient();
    if (!db) throw new Error('SUPABASE_SECRET_KEY is not set');

    const member = await getCurrentMember();
    const reporter = member.ok
      ? { profileId: member.profileId, deviceId: null }
      : { profileId: null, deviceId: await deviceId() };

    const { data, error } = await db.rpc(input.fn, {
      p_review_id: input.reviewId,
      p_reason_code: input.reasonCode,
      p_reporter_profile_id: reporter.profileId,
      p_reporter_device_id: reporter.deviceId,
    });
    if (error) throw error;
    if (data === 'not_found') return { ok: false, error: input.notFound };
    if (data === 'accepted') {
      after(() =>
        notifyAboutReview({ notifier: getReviewNotifier(), db }, input.reviewId, input.notification)
      );
    }
    return { ok: true };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: input.action } });
    return { ok: false, error: FAILED };
  }
}

/** 端末の印 (cookie)。無いか形が違えば作り直す */
async function deviceId(): Promise<string> {
  const store = await cookies();
  const current = store.get(REPORTER_DEVICE_COOKIE)?.value;
  if (current && z.uuid().safeParse(current).success) return current;

  const created = randomUUID();
  store.set(REPORTER_DEVICE_COOKIE, created, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DEVICE_COOKIE_MAX_AGE,
  });
  return created;
}
