import 'server-only';

import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';

import { presentEnvValue } from '@revolution/slack/env';
import type { SlackMessage } from '@revolution/slack/post-message';
import { escapeAndTruncate } from '@revolution/slack/text';
import type { EventCommentReportReason } from '@revolution/schemas/event-comment';
import type {
  ProfileImageReportReason,
  ReviewReportReason,
} from '@revolution/schemas/review-constants';

import {
  EVENT_COMMENT_REPORT_REASON_LABELS,
  PROFILE_IMAGE_REPORT_REASON_LABELS,
  REPORT_REASON_LABELS,
} from './labels';
import { notifySlack, type SlackDestination, type SlackEnv } from './notify-slack';

/**
 * 会員の動作を Slack で BOSS に知らせる (S4 / one-more-time #169)。
 *
 * - 要対応 (`attention`、BOSS へのメンション): 新しい通報 (口コミ・プロフィール画像・企画のコメント) / AI の審査で
 *   BOSS の確認待ちになった口コミ / 企画のコメントの 1 日の上限に達した会員 (荒らしの兆し)
 * - お知らせ (`notice`): 口コミの投稿・編集して出し直し・削除 / AI の審査の結果 (公開・差し戻し) /
 *   会員登録 / 記事へのいいね
 * - 載せるのは表示名・開催名・星・本文の冒頭・管理アプリへのリンクだけ。メールアドレス・写真・通報した人・
 *   理由のひとことは載せない (仕様 #156)
 * - 入口 (Server Action の `after()`) から 1 回ずつ送る。送信も文の組み立ても例外を外へ出さない
 *   (通知の失敗で会員の操作を失敗させない。失敗は Sentry に残す)。再送はしない
 *
 * 送らない物: 「参考になった」・下書きの保存・BOSS が管理アプリでした操作・企画のコメントの投稿と編集と削除と
 * いいね・連続投稿の間隔に当たったこと (普通の会員も当たるため)
 */

/** 通知の文に使う口コミの中身 (service role で読む。loadReviewSummary) */
export type ReviewSummary = {
  reviewId: number;
  /** 投稿者の profiles.id (画像の通報の管理アプリへのリンクに使う) */
  authorId?: string | null;
  /** 投稿者の表示名。退会済みなら null */
  authorName: string | null;
  eventName: string;
  venueName: string | null;
  rating: number | null;
  body: string | null;
};

/** 通知の文に使う企画のコメントの中身 (service role で読む。loadEventCommentSummary) */
export type EventCommentSummary = {
  commentId: number;
  /** 書いた会員の表示名。退会済みなら null */
  authorName: string | null;
  eventName: string;
  body: string;
  isReply: boolean;
};

export type ReviewNotification =
  | { type: 'review_submitted' | 'review_edited' | 'review_deleted'; review: ReviewSummary }
  | {
      type: 'review_screened';
      review: ReviewSummary;
      status: 'published' | 'rejected' | 'needs_review';
      /** BOSS の確認待ちになった理由が AI の審査の失敗か (迷ったのではなく) */
      aiFailure: boolean;
      /**
       * 審査のきっかけ。会員の提出・出し直しの後なら、それと結果を 1 通にまとめる (1 実行 1 通)。
       * 管理アプリの「もう一度 AI にかける」の後は無し
       */
      trigger?: 'submitted' | 'edited';
    }
  | { type: 'review_reported'; review: ReviewSummary; reasonCode: ReviewReportReason }
  /** 口コミの投稿者のプロフィール画像が通報された (#172)。画像そのものは載せない */
  | { type: 'profile_image_reported'; review: ReviewSummary; reasonCode: ProfileImageReportReason }
  /** 企画のコメントが通報された。autoHidden = この通報で異なる会員 3 人がそろい、自動で非表示にした */
  | {
      type: 'event_comment_reported';
      comment: EventCommentSummary;
      reasonCode: EventCommentReportReason;
      autoHidden: boolean;
    }
  /** 会員が企画のコメントの 1 日の上限に達した (その上限の 1 件を書いた時に 1 回) */
  | { type: 'event_comment_daily_limit'; comment: EventCommentSummary }
  | { type: 'member_joined'; displayName: string }
  | { type: 'article_liked'; displayName: string | null; articleTitle: string };

/** 本文の冒頭の長さ (字) */
export const BODY_EXCERPT_CHARS = 80;
/** 表示名・開催名などの 1 項目の長さの上限 (字)。外から来た値なので切り詰める */
const NAME_MAX_CHARS = 100;

const DELETED_MEMBER = '退会済みユーザー';

/** 通知の文を作る (Layer 1)。宛先と、Slack に送る text / blocks を返す */
export function buildSlackMessage(
  notification: ReviewNotification,
  options: { adminUrl?: string | null } = {}
): { destination: SlackDestination; message: SlackMessage } {
  const adminUrl = options.adminUrl?.replace(/\/+$/, '') || null;
  const { destination, headline, lines, link } = describe(notification, adminUrl);
  const body = [`*${headline}*`, ...lines, link].filter(Boolean).join('\n');
  return {
    destination,
    message: {
      // 通知の代わりの文 (プッシュ通知などに出る)。見出しだけにする
      text: headline,
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: body } }],
    },
  };
}

function describe(
  notification: ReviewNotification,
  adminUrl: string | null
): { destination: SlackDestination; headline: string; lines: string[]; link: string | null } {
  switch (notification.type) {
    case 'review_submitted':
      return reviewMessage('notice', '口コミが投稿されました', notification.review, adminUrl);
    case 'review_edited':
      return reviewMessage(
        'notice',
        '口コミが直して出し直されました',
        notification.review,
        adminUrl
      );
    case 'review_deleted':
      // 消した口コミは管理アプリで開けないので、リンクを付けない
      return reviewMessage('notice', '口コミが削除されました', notification.review, null);
    case 'review_screened': {
      const lead =
        notification.trigger === 'submitted'
          ? '口コミが投稿され、'
          : notification.trigger === 'edited'
            ? '口コミが直して出し直され、'
            : '';
      if (notification.status === 'published') {
        return reviewMessage('notice', `${lead}AI が公開しました`, notification.review, adminUrl);
      }
      if (notification.status === 'rejected') {
        return reviewMessage('notice', `${lead}AI が差し戻しました`, notification.review, adminUrl);
      }
      return reviewMessage(
        'attention',
        notification.aiFailure
          ? `${lead}AI の審査に失敗しました (確認待ち)`
          : `${lead}AI が判断に迷いました (確認待ち)`,
        notification.review,
        adminUrl
      );
    }
    case 'review_reported':
      return reviewMessage(
        'attention',
        `口コミが通報されました (${REPORT_REASON_LABELS[notification.reasonCode]})`,
        notification.review,
        adminUrl,
        { adminPath: `reports/${notification.review.reviewId}` }
      );
    case 'profile_image_reported':
      // 画像の通報は会員ごとのページ (投稿者が分からない時はリンクを付けない)。本文の冒頭は画像に関係ないので
      // 載せない (投稿者と、どの口コミから通報されたかだけ)
      return reviewMessage(
        'attention',
        `プロフィール画像が通報されました (${PROFILE_IMAGE_REPORT_REASON_LABELS[notification.reasonCode]})`,
        notification.review,
        adminUrl,
        {
          adminPath: notification.review.authorId
            ? `reports/profiles/${notification.review.authorId}`
            : null,
          excerpt: false,
        }
      );
    case 'event_comment_reported': {
      const reason = EVENT_COMMENT_REPORT_REASON_LABELS[notification.reasonCode];
      return commentMessage(
        notification.autoHidden
          ? `コメントが通報され、自動で非表示にしました (${reason})`
          : `コメントが通報されました (${reason})`,
        notification.comment
      );
    }
    case 'event_comment_daily_limit':
      return commentMessage('コメントの 1 日の上限に達した会員がいます', notification.comment);
    case 'member_joined':
      return {
        destination: 'notice',
        headline: '会員が登録しました',
        lines: [text(notification.displayName)],
        link: null,
      };
    case 'article_liked':
      return {
        destination: 'notice',
        headline: '記事にいいねが付きました',
        lines: [
          `${text(notification.articleTitle)} ・ ${text(notification.displayName ?? DELETED_MEMBER)}`,
        ],
        link: null,
      };
  }
}

function reviewMessage(
  destination: SlackDestination,
  headline: string,
  review: ReviewSummary,
  adminUrl: string | null,
  options: {
    /** 管理アプリの中のパス (既定は口コミの確認のページ)。null ならリンクを付けない */
    adminPath?: string | null;
    /** 本文の冒頭を載せるか (既定は載せる) */
    excerpt?: boolean;
  } = {}
) {
  const adminPath =
    options.adminPath === undefined ? `reviews/${review.reviewId}` : options.adminPath;
  const place = [review.eventName, review.venueName].filter(Boolean).join(' ');
  return {
    destination,
    headline,
    lines: memberActivityLines(
      [
        text(review.authorName ?? DELETED_MEMBER),
        text(place),
        review.rating ? `星 ${review.rating}` : null,
      ],
      options.excerpt === false ? null : review.body
    ),
    link: adminUrl && adminPath ? `<${adminUrl}/${adminPath}|管理アプリで開く>` : null,
  };
}

/**
 * 企画のコメントの知らせ。管理アプリのコメントの通報のページはまだ無いので、リンクは付けない
 * (one-more-time の企画ページのブラッシュアップの PR3 で足す)
 */
function commentMessage(headline: string, comment: EventCommentSummary) {
  return {
    destination: 'attention' as const,
    headline,
    lines: memberActivityLines(
      [
        text(comment.authorName ?? DELETED_MEMBER),
        text(comment.eventName),
        comment.isReply ? '返信' : null,
      ],
      comment.body
    ),
    link: null,
  };
}

/** 会員の動作の通知の本文: 「名前 ・ 場所 ・ …」の 1 行と、本文の冒頭 (あれば) */
function memberActivityLines(meta: Array<string | null>, body: string | null | undefined) {
  const excerpt = body?.replace(/\s+/g, ' ').trim();
  return [
    meta.filter(Boolean).join(' ・ '),
    excerpt ? `> ${escapeAndTruncate(excerpt, BODY_EXCERPT_CHARS)}` : null,
  ].filter((line): line is string => Boolean(line));
}

/** 外から来た 1 項目 (表示名・開催名・記事のタイトル)。切り詰めてからエスケープする */
function text(value: string): string {
  return escapeAndTruncate(value.replace(/\s+/g, ' ').trim(), NAME_MAX_CHARS);
}

/**
 * 通知の文に使う口コミの中身を読む (service role)。消した口コミも読める (削除の知らせのため)。
 * 見つからなければ null
 */
export async function loadReviewSummary(
  db: SupabaseClient,
  reviewId: number
): Promise<ReviewSummary | null> {
  const { data, error } = await db
    .from('reviews')
    .select(
      'id, user_id, rating, body, profiles!user_id(display_name, username, withdrawn_at), occurrences(venue_label, venues(name), events(name))'
    )
    .eq('id', reviewId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as unknown as {
    id: number;
    user_id: string | null;
    rating: number | null;
    body: string | null;
    profiles: {
      display_name: string | null;
      username: string | null;
      withdrawn_at: string | null;
    } | null;
    occurrences: {
      venue_label: string | null;
      venues: { name: string } | null;
      events: { name: string } | null;
    } | null;
  };
  return {
    reviewId: row.id,
    authorId: row.user_id,
    // 退会した会員は名前を出さない (公開サイトの口コミの一覧と同じ扱い)
    authorName: row.profiles?.withdrawn_at
      ? null
      : (row.profiles?.display_name ?? row.profiles?.username ?? null),
    eventName: row.occurrences?.events?.name ?? '',
    venueName: row.occurrences?.venues?.name ?? row.occurrences?.venue_label ?? null,
    rating: row.rating,
    body: row.body,
  };
}

/** 通知を送る口。送信の手段 (Slack / テストの偽物) を差し替えられる */
export type ReviewNotifier = {
  /** 送り先が設定されているか。false なら、通知の文のための読み取りもしない */
  enabled: boolean;
  /** 送る。例外を外へ出さない */
  notify(notification: ReviewNotification): Promise<void>;
};

/** Slack に送る実体。env が無ければ何も送らない (notifySlack の決まり) */
export function createSlackNotifier(
  options: { adminUrl?: string | null; env?: SlackEnv } = {}
): ReviewNotifier {
  const env = options.env ?? process.env;
  return {
    enabled: Boolean(presentEnvValue(env.SLACK_BOT_TOKEN)),
    async notify(notification) {
      try {
        const { destination, message } = buildSlackMessage(notification, options);
        await notifySlack(destination, message, env);
      } catch (error) {
        reportNotifyError(error, notification.type);
      }
    },
  };
}

/**
 * 口コミについて知らせる。中身を読んでから通知を作る。読めなかった・送れなかった時も例外を外へ出さない
 * (入口の `after()` から呼ぶ)
 */
export function notifyAboutReview(
  deps: NotifyDeps,
  reviewId: number,
  build: (review: ReviewSummary) => ReviewNotification
): Promise<void> {
  return notifyAbout(deps, 'review', () => loadReviewSummary(deps.db, reviewId), build);
}

/**
 * 企画のコメントについて知らせる。中身を読んでから通知を作る。読めなかった・送れなかった時も例外を外へ出さない
 * (入口の `after()` から呼ぶ)
 */
export function notifyAboutEventComment(
  deps: NotifyDeps,
  commentId: number,
  build: (comment: EventCommentSummary) => ReviewNotification
): Promise<void> {
  return notifyAbout(
    deps,
    'event_comment',
    () => loadEventCommentSummary(deps.db, commentId),
    build
  );
}

type NotifyDeps = { notifier: ReviewNotifier; db: SupabaseClient };

/** 中身を読んでから通知を作って送る。読めなかった・送れなかった時も例外を外へ出さない (Sentry に残す) */
async function notifyAbout<T>(
  deps: NotifyDeps,
  kind: string,
  load: () => Promise<T | null>,
  build: (summary: T) => ReviewNotification
): Promise<void> {
  if (!deps.notifier.enabled) return;
  try {
    const summary = await load();
    if (!summary) return;
    await deps.notifier.notify(build(summary));
  } catch (error) {
    reportNotifyError(error, kind);
  }
}

/** 通知の文に使う企画のコメントの中身を読む (service role。消した・非表示の物も読める)。無ければ null */
export async function loadEventCommentSummary(
  db: SupabaseClient,
  commentId: number
): Promise<EventCommentSummary | null> {
  const { data, error } = await db.rpc('get_event_comment_notice', { p_comment_id: commentId });
  if (error) throw error;
  const row = (
    data as Array<{
      comment_id: number;
      author_name: string | null;
      event_name: string;
      body: string;
      is_reply: boolean;
    }> | null
  )?.[0];
  if (!row) return null;
  return {
    commentId: row.comment_id,
    authorName: row.author_name,
    eventName: row.event_name,
    body: row.body,
    isReply: row.is_reply,
  };
}

function reportNotifyError(error: unknown, kind: string): void {
  try {
    Sentry.captureException(error, { tags: { part: 'slack-notification', kind } });
  } catch {
    // 記録の手段が無いので、ここでは何もしない
  }
}
