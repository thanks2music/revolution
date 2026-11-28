import 'server-only';

import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import {
  PROFILE_IMAGE_REPORT_REASONS,
  REVIEW_REPORT_REASONS,
  REVIEW_STATUSES,
  type ProfileImageReportReason,
  type ReviewReportReason,
  type ReviewStatus,
} from '@revolution/schemas/review';

import {
  isForbidden,
  toPhotoMarks,
  toWriteOutcome,
  type ModerationDeps,
  type PhotoDecision,
} from './moderation';
import { AVATAR_SCREENING_WIDTH } from '@revolution/schemas/profile-avatar';

import { deleteAvatarObjects } from './avatar/objects';
import { syncPhotoDeliverySafely } from './photos/delivery';
import { storedVariantKey } from './photos/storage';

/**
 * 通報の処理 (管理アプリ、one-more-time #168)。通報の一覧と、通報された口コミの処理。
 * 書き方は moderation.ts と同じ: BOSS のログインのクライアントで admin の DB の関数 (migration 0029) を呼び、
 * 配信側の写真の同期は service role で行う。口コミの確認 (写真・判断の記録・未処理の通報) は
 * moderation.ts の `getReviewForModeration` を使う
 */

const ReportQueueRowSchema = z.object({
  review_id: z.number(),
  status: z.enum(REVIEW_STATUSES),
  event_name: z.string(),
  venue_name: z.string().nullable(),
  report_count: z.number().int().min(1),
  first_reported_at: z.string(),
  reasons: z.partialRecord(z.enum(REVIEW_REPORT_REASONS), z.number().int().min(1)),
});

export type ReportQueueItem = {
  reviewId: number;
  status: ReviewStatus;
  eventName: string;
  venueName: string | null;
  reportCount: number;
  firstReportedAt: string;
  /** 理由ごとの件数 (多い順。同じ数なら理由の並び順) */
  reasons: { code: ReviewReportReason; count: number }[];
};

/** 理由ごとの件数を、多い順 (同じ数なら `order` の並び順) に並べる */
export function sortReasonCounts<T extends string>(
  counts: Partial<Record<T, number>>,
  order: readonly T[]
): { code: T; count: number }[] {
  return order
    .flatMap(code => {
      const count = counts[code];
      return count ? [{ code, count }] : [];
    })
    .sort((a, b) => b.count - a.count);
}

export async function listReportQueue(
  adminDb: SupabaseClient
): Promise<{ kind: 'ok'; items: ReportQueueItem[] } | { kind: 'forbidden' }> {
  const { data, error } = await adminDb.rpc('admin_list_review_reports');
  if (isForbidden(error)) return { kind: 'forbidden' };
  // 0029 の前の DB (アプリの deploy が migration より先に終わった時) では関数が無い。確認待ちの一覧まで
  // 止めないよう、通報は無いものとして扱う
  if (error?.code === 'PGRST202') return { kind: 'ok', items: [] };
  if (error) throw error;
  const items = z
    .array(ReportQueueRowSchema)
    .parse(data ?? [])
    .map(row => ({
      reviewId: row.review_id,
      status: row.status,
      eventName: row.event_name,
      venueName: row.venue_name,
      reportCount: row.report_count,
      firstReportedAt: row.first_reported_at,
      reasons: sortReasonCounts(row.reasons, REVIEW_REPORT_REASONS),
    }));
  return { kind: 'ok', items };
}

export type ReportOutcome =
  /** 非公開にする。理由は通報の 8 つから、ひとことは任意 (投稿者のマイページに出る) */
  | { outcome: 'hide'; reasonCode: ReviewReportReason; reasonNote: string | null }
  /** 公開のまま (ネタバレの印と写真の非公開を当てる。何も変えなければ「問題なし」) */
  | { outcome: 'keep' };

/** 記録した処理: 非公開にした / 直して公開のまま / 問題なし (admin_handle_review_reports が返す値) */
export const REPORT_HANDLING_ACTIONS = ['hidden', 'kept', 'dismissed'] as const;
export type ReportAction = (typeof REPORT_HANDLING_ACTIONS)[number];

function isReportAction(value: unknown): value is ReportAction {
  return REPORT_HANDLING_ACTIONS.some(action => action === value);
}

export type ReportWriteOutcome =
  | { kind: 'applied'; action: ReportAction }
  /** 読んだ後に投稿者が出し直した・削除した、または見た通報がもう閉じていた (別のタブで処理した) */
  | { kind: 'superseded' }
  | { kind: 'photos_changed' }
  /** 口コミが公開でなくなっていた (編集されて審査中など)。変えずに閉じることだけができる */
  | { kind: 'not_published' }
  | { kind: 'forbidden' };

/**
 * 通報された口コミを処理し、画面で見た通報 (`reportIds`) を閉じる。`photos` は読んだ写真の全部の判断、
 * `hasSpoiler` は画面のネタバレの印。読んだ時の `submittedAt` と写真の集まりが今と違えば書かない。
 * 書けたら配信側の写真を合わせる (非公開にした口コミ・写真を消す)
 */
export async function handleReviewReports(
  deps: ModerationDeps,
  input: {
    reviewId: number;
    submittedAt: string;
    reportIds: number[];
    hasSpoiler: boolean;
    photos: PhotoDecision[];
  } & ReportOutcome
): Promise<ReportWriteOutcome> {
  const { data, error } = await deps.adminDb.rpc('admin_handle_review_reports', {
    p_review_id: input.reviewId,
    p_submitted_at: input.submittedAt,
    p_report_ids: input.reportIds,
    p_outcome: input.outcome,
    p_reason_code: input.outcome === 'hide' ? input.reasonCode : null,
    p_reason_note: input.outcome === 'hide' ? input.reasonNote : null,
    p_has_spoiler: input.hasSpoiler,
    p_photo_marks: toPhotoMarks(input.photos),
  });
  if (!error && isReportAction(data)) {
    // 写真か状態が変わった時だけ配信側を合わせる (問題なしで閉じた時は何も変わっていない)
    if (data !== 'dismissed' && deps.storage) {
      await syncPhotoDeliverySafely({ db: deps.serviceDb, storage: deps.storage }, input.reviewId);
    }
    return { kind: 'applied', action: data };
  }
  if (!error && data === 'not_published') return { kind: 'not_published' };
  const outcome = toWriteOutcome(data, error);
  if (outcome.kind === 'applied') throw new Error(`unexpected report result: ${String(data)}`);
  return outcome;
}

// ───────────────────────────────────────────────
// プロフィール画像の通報 (one-more-time #172、migration 0032)
// ───────────────────────────────────────────────
//
// 通報は会員を指し、画像は持たない。処理の前に本人が画像を替えた・外した時は、今の画像で判断する。
// 外すと DB が画像の列を空にし (以後は設定できない)、ここで保管側・配信側の物を消す

const ImageReasonCountsSchema = z.partialRecord(
  z.enum(PROFILE_IMAGE_REPORT_REASONS),
  z.number().int().min(1)
);

const ImageReportQueueRowSchema = z.object({
  profile_id: z.string(),
  display_name: z.string().nullable(),
  username: z.string().nullable(),
  has_image: z.boolean(),
  report_count: z.number().int().min(1),
  first_reported_at: z.string(),
  reasons: ImageReasonCountsSchema,
});

export type ImageReportQueueItem = {
  profileId: string;
  /** 表示名 (無ければユーザー名) */
  name: string;
  /** 今、公開中の画像があるか */
  hasImage: boolean;
  reportCount: number;
  firstReportedAt: string;
  reasons: { code: ProfileImageReportReason; count: number }[];
};

function memberName(row: { display_name: string | null; username: string | null }): string {
  return row.display_name ?? row.username ?? '名前のない会員';
}

export async function listImageReportQueue(
  adminDb: SupabaseClient
): Promise<{ kind: 'ok'; items: ImageReportQueueItem[] } | { kind: 'forbidden' }> {
  const { data, error } = await adminDb.rpc('admin_list_profile_image_reports');
  if (isForbidden(error)) return { kind: 'forbidden' };
  // 0032 の前の DB (アプリの deploy が migration より先に終わった時) では関数が無い。通報は無いものとして扱う
  if (error?.code === 'PGRST202') return { kind: 'ok', items: [] };
  if (error) throw error;
  const items = z
    .array(ImageReportQueueRowSchema)
    .parse(data ?? [])
    .map(row => ({
      profileId: row.profile_id,
      name: memberName(row),
      hasImage: row.has_image,
      reportCount: row.report_count,
      firstReportedAt: row.first_reported_at,
      reasons: sortReasonCounts(row.reasons, PROFILE_IMAGE_REPORT_REASONS),
    }));
  return { kind: 'ok', items };
}

const ImageReportSchema = z.object({
  profile_id: z.string(),
  display_name: z.string().nullable(),
  username: z.string().nullable(),
  avatar_public_key: z.string().nullable(),
  avatar_removed_at: z.string().nullable(),
  open_reports: z.array(
    z.object({
      id: z.number(),
      reason_code: z.enum(PROFILE_IMAGE_REPORT_REASONS),
      created_at: z.string(),
    })
  ),
});

export type ImageReport = {
  profileId: string;
  name: string;
  /** 今、公開中の画像を見る URL (保管側の 256 の WebP を短時間だけ)。無ければ null */
  imageUrl: string | null;
  /** 画面に出した画像のキー (公開中の画像が無ければ null)。処理の時に渡し、見た後に替わっていたら書かない */
  seenKey: string | null;
  /** BOSS が外した日時 (外した後に届いた通報を閉じる時に出す) */
  removedAt: string | null;
  openReports: { id: number; reasonCode: ProfileImageReportReason; createdAt: string }[];
  /** 未処理の通報の理由ごとの件数 (多い順) */
  reasons: { code: ProfileImageReportReason; count: number }[];
};

export async function getImageReport(
  deps: Pick<ModerationDeps, 'adminDb' | 'storage'>,
  profileId: string
): Promise<{ kind: 'ok'; report: ImageReport } | { kind: 'not_found' } | { kind: 'forbidden' }> {
  const { data, error } = await deps.adminDb.rpc('admin_get_profile_image_report', {
    p_profile_id: profileId,
  });
  if (isForbidden(error)) return { kind: 'forbidden' };
  if (error) throw error;
  if (!data) return { kind: 'not_found' };
  const row = ImageReportSchema.parse(data);
  const key = row.avatar_public_key;
  const counts: Partial<Record<ProfileImageReportReason, number>> = {};
  for (const report of row.open_reports)
    counts[report.reason_code] = (counts[report.reason_code] ?? 0) + 1;
  return {
    kind: 'ok',
    report: {
      profileId: row.profile_id,
      name: memberName(row),
      imageUrl:
        key && deps.storage
          ? await deps.storage.presignStoredRead(
              storedVariantKey(key, AVATAR_SCREENING_WIDTH, 'webp')
            )
          : null,
      seenKey: key,
      removedAt: row.avatar_removed_at,
      openReports: row.open_reports.map(report => ({
        id: report.id,
        reasonCode: report.reason_code,
        createdAt: report.created_at,
      })),
      reasons: sortReasonCounts(counts, PROFILE_IMAGE_REPORT_REASONS),
    },
  };
}

const ImageHandlingResultSchema = z.object({
  result: z.enum(['removed', 'dismissed', 'superseded']),
  removed_key: z.string().nullable(),
});

export type ImageReportWriteOutcome =
  | { kind: 'applied'; action: 'image_removed' | 'image_dismissed' }
  /** 見た通報がもう閉じていた (別のタブで処理した)、または見た後に本人が画像を替えた・外した */
  | { kind: 'superseded' }
  | { kind: 'forbidden' };

/**
 * 画像の通報を処理し、画面で見た通報 (`reportIds`) を閉じる。外した時は、外す前の画像の物を保管側・配信側から
 * 消す。消せなかった時は Sentry に送り、DB の結果は戻さない (外したことは確定している)
 */
export async function handleImageReports(
  deps: ModerationDeps,
  input: {
    profileId: string;
    reportIds: number[];
    outcome: 'remove' | 'dismiss';
    /** 画面で見た画像のキー (getImageReport の seenKey) */
    seenKey: string | null;
  }
): Promise<ImageReportWriteOutcome> {
  const { data, error } = await deps.adminDb.rpc('admin_handle_profile_image_reports', {
    p_profile_id: input.profileId,
    p_report_ids: input.reportIds,
    p_outcome: input.outcome,
    p_seen_key: input.seenKey,
  });
  if (isForbidden(error)) return { kind: 'forbidden' };
  if (error) throw error;
  const result = ImageHandlingResultSchema.parse(data);
  if (result.result === 'superseded') return { kind: 'superseded' };
  if (result.removed_key) {
    // DB からはキーが消えているので、消し損ねた時は Sentry に会員とキーを残す (手で配信側から消すため)
    const context = {
      tags: { part: 'avatar-removal-cleanup' },
      extra: { profileId: input.profileId, key: result.removed_key },
    };
    if (!deps.storage) {
      Sentry.captureMessage('avatar removed but photo storage is not configured', {
        level: 'error',
        ...context,
      });
    } else {
      try {
        await deleteAvatarObjects(deps.storage, result.removed_key);
      } catch (cleanupError) {
        Sentry.captureException(cleanupError, context);
      }
    }
  }
  return {
    kind: 'applied',
    action: result.result === 'removed' ? 'image_removed' : 'image_dismissed',
  };
}
