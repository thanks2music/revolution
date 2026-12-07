'use server';

/**
 * 企画のコメント (migration 0037)。書く・返信する・直す・消す・いいね・通報・一覧の続き・自分のコメント。
 *
 * - 書く・返信・直す・消す・いいねは、会員 (ログインとプロフィールの登録を済ませた人) だけ。会員を
 *   getCurrentMember で確かめてから、service role で DB の関数を呼ぶ (表と書き込みの関数は anon /
 *   authenticated に渡していない)
 * - AI の審査はしない。上限 (300 字・1 日 100 件・30 秒) は DB の関数が決め、ここは結果を画面の言葉にする
 * - 通報は未ログインでもできる (端末の cookie の乱数。口コミの通報と同じ)。新しく入った通報と、会員が 1 日の
 *   上限に達したことは、Slack の要対応で BOSS に知らせる (自動の非表示は、その通報の知らせに書く)
 * - 書く・直す・消す・自動の非表示の後は、企画のページを作り直す (ISR)。いいねでは作り直さない
 *   (押す回数が多い。件数は画面で先に変え、ページは 2 分ごとに作り直る)
 *
 * throw せず型付きの結果を返す。未ログイン・上限・消えたコメントは利用者の操作なので Sentry に送らない。
 */

import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';

import { getCurrentMember, memberRedirect } from '@/lib/auth/member';
import {
  emptyEventCommentViewerState,
  type EventCommentAuthor,
  type EventCommentPage,
  type EventCommentReply,
  type EventCommentViewerState,
  type MyEventCommentPage,
  type NewEventComment,
} from '@/lib/event/comment-types';
import {
  fetchEventCommentReplies,
  fetchEventComments,
  fetchEventCommentViewerState,
  fetchMyEventComments,
} from '@/lib/event/comments';
import { PRIMARY_CATEGORY_EMBED } from '@/lib/event/contracts';
import { getEventUrl } from '@/lib/event/event-url';
import { getReviewNotifier } from '@/lib/reviews/notifier';
import { reporterDeviceId } from '@/lib/reviews/reporter-device';
import { createAdminClient } from '@/lib/supabase/admin';
import { createPublicClient } from '@/lib/supabase/public';
import { notifyAboutEventComment } from '@revolution/reviews/notifications';
import {
  EVENT_COMMENT_DAILY_LIMIT,
  EVENT_COMMENT_REPORT_REASONS,
  EVENT_COMMENT_SORTS,
  EventCommentBodySchema,
} from '@revolution/schemas/event-comment';

const FAILED = '送れませんでした。時間をおいて、もう一度お試しください';
const NOT_FOUND = 'このコメントは見つかりません (消されたか、表示をやめた可能性があります)';

const IdSchema = z.number().int().positive();

/**
 * 一覧の読み飛ばす件数。上限は 1 つの企画で現実にありうる数より十分に大きく、DB の integer に収まる値
 * (収まらない値は DB のエラーになり、誰でも Sentry に送れてしまう)
 */
const OffsetSchema = z.number().int().min(0).max(100_000);

/** 会員でない時の結果。needs: login = ログインへ、onboarding = プロフィールの登録へ案内する */
type NeedsMember = { ok: false; error: string; needs: 'login' | 'onboarding' };

export type PostEventCommentResult =
  | { ok: true; comment: NewEventComment }
  | NeedsMember
  /** too_soon = 30 秒たっていない (retryAfterSeconds) / daily_limit = 今日はもう書けない */
  | { ok: false; error: string; reason: 'too_soon'; retryAfterSeconds: number }
  | { ok: false; error: string; reason?: 'daily_limit' | 'invalid' | 'not_found' | 'failed' };

export type EditEventCommentResult =
  { ok: true; body: string } | NeedsMember | { ok: false; error: string };

export type SimpleResult = { ok: true } | NeedsMember | { ok: false; error: string };

export type SetEventCommentLikeResult =
  { ok: true; liked: boolean; count: number } | NeedsMember | { ok: false; error: string };

export type LoadResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function requireMember(): Promise<{ ok: true; profileId: string } | NeedsMember> {
  const member = await getCurrentMember();
  if (member.ok) return member;
  const needs = memberRedirect(member.reason);
  return {
    ok: false,
    error: needs === 'login' ? 'ログインしてください' : 'プロフィールの登録を済ませてください',
    needs,
  };
}

function adminClient(): SupabaseClient {
  const db = createAdminClient();
  if (!db) throw new Error('SUPABASE_SECRET_KEY is not set');
  return db;
}

/**
 * 企画のページを作り直す (URL の種別を読んでから)。失敗しても操作は成功として返す (Sentry に残す。
 * ページは 2 分ごとに作り直る)
 */
async function revalidateEventPage(eventId: number, action: string): Promise<void> {
  try {
    const { data, error } = await createPublicClient()
      .from('events')
      .select(PRIMARY_CATEGORY_EMBED)
      .eq('id', eventId)
      .maybeSingle();
    if (error) throw error;
    const slug = (data as { primaryCategory: { slug: string } | null } | null)?.primaryCategory
      ?.slug;
    if (slug) revalidatePath(getEventUrl({ id: eventId, primaryCategory: { slug } }));
  } catch (error) {
    Sentry.captureException(error, { tags: { action, part: 'revalidate' } });
  }
}

/** 書いた本人の表示 (書いた直後の画面に足すため) */
async function ownAuthor(db: SupabaseClient, profileId: string): Promise<EventCommentAuthor> {
  const { data, error } = await db
    .from('profiles')
    .select('display_name, username, avatar_public_key, published_review_count')
    .eq('id', profileId)
    .single();
  if (error) throw error;
  return {
    name: (data.display_name as string | null) || (data.username as string | null),
    username: data.username as string | null,
    avatarKey: data.avatar_public_key as string | null,
    hasPublicProfile: (data.published_review_count as number) > 0,
  };
}

/**
 * 書いた直後の表示用。コメントはもう保存されているので、読み取りに失敗しても「送れませんでした」にしない
 * (送り直すと二重に投稿される)。名前の無い表示で返し、次の読み込みで正しい名前になる
 */
async function ownAuthorOrAnonymous(
  db: SupabaseClient,
  profileId: string
): Promise<EventCommentAuthor> {
  try {
    return await ownAuthor(db, profileId);
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'postEventComment', part: 'author' } });
    return { name: null, username: null, avatarKey: null, hasPublicProfile: false };
  }
}

/** コメントを書く (parentId があれば、その返信)。書いたコメントを返す (画面に先に足すため) */
export async function postEventComment(input: {
  eventId: number;
  body: string;
  parentId?: number | null;
}): Promise<PostEventCommentResult> {
  const body = EventCommentBodySchema.safeParse(input.body);
  if (!body.success) {
    return { ok: false, error: body.error.issues[0].message, reason: 'invalid' };
  }
  const parentId = input.parentId ?? null;
  if (
    !IdSchema.safeParse(input.eventId).success ||
    (parentId !== null && !IdSchema.safeParse(parentId).success)
  ) {
    return { ok: false, error: NOT_FOUND, reason: 'not_found' };
  }
  try {
    const member = await requireMember();
    if (!member.ok) return member;

    const db = adminClient();
    const { data, error } = await db.rpc('create_event_comment', {
      p_profile_id: member.profileId,
      p_event_id: input.eventId,
      p_parent_id: parentId,
      p_body: body.data,
    });
    if (error) throw error;
    const row = (
      data as Array<{
        result: string;
        comment_id: number | null;
        retry_after_seconds: number | null;
        reached_daily_limit: boolean;
      }>
    )[0];

    switch (row?.result) {
      case 'created':
        break;
      case 'too_soon':
        return {
          ok: false,
          error: '続けて投稿できません',
          reason: 'too_soon',
          retryAfterSeconds: row.retry_after_seconds ?? 1,
        };
      case 'daily_limit':
        return {
          ok: false,
          error: `今日はこれ以上コメントできません (コメントと返信は、1日に${EVENT_COMMENT_DAILY_LIMIT}件までです)`,
          reason: 'daily_limit',
        };
      case 'invalid_body':
        return { ok: false, error: 'コメントを入力してください', reason: 'invalid' };
      case 'not_member':
        return { ok: false, error: 'プロフィールの登録を済ませてください', needs: 'onboarding' };
      case 'not_found':
        return {
          ok: false,
          error: parentId === null ? 'この企画にはコメントできません' : NOT_FOUND,
          reason: 'not_found',
        };
      default:
        throw new Error(`create_event_comment returned ${String(row?.result)}`);
    }

    const commentId = row.comment_id!;
    await revalidateEventPage(input.eventId, 'postEventComment');
    if (row.reached_daily_limit) {
      after(() =>
        notifyAboutEventComment({ notifier: getReviewNotifier(), db }, commentId, comment => ({
          type: 'event_comment_daily_limit',
          comment,
        }))
      );
    }

    return {
      ok: true,
      comment: {
        id: commentId,
        parentId,
        body: body.data,
        createdAt: new Date().toISOString(),
        edited: false,
        likeCount: 0,
        author: await ownAuthorOrAnonymous(db, member.profileId),
      },
    };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'postEventComment' } });
    return { ok: false, error: FAILED, reason: 'failed' };
  }
}

/** 自分のコメントを直す (消していない・非表示でない物)。整えた本文を返す */
export async function editEventComment(
  commentId: number,
  rawBody: string
): Promise<EditEventCommentResult> {
  const body = EventCommentBodySchema.safeParse(rawBody);
  if (!body.success) return { ok: false, error: body.error.issues[0].message };
  if (!IdSchema.safeParse(commentId).success) return { ok: false, error: NOT_FOUND };
  try {
    const member = await requireMember();
    if (!member.ok) return member;

    const { data, error } = await adminClient().rpc('edit_event_comment', {
      p_profile_id: member.profileId,
      p_comment_id: commentId,
      p_body: body.data,
    });
    if (error) throw error;
    const row = (data as Array<{ result: string; event_id: number | null }>)[0];
    if (row?.result === 'invalid_body') return { ok: false, error: 'コメントを入力してください' };
    if (row?.result !== 'updated') return { ok: false, error: NOT_FOUND };

    await revalidateEventPage(row.event_id!, 'editEventComment');
    return { ok: true, body: body.data };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'editEventComment' } });
    return { ok: false, error: FAILED };
  }
}

/** 自分のコメントを消す (非表示のコメントも消せる) */
export async function deleteEventComment(commentId: number): Promise<SimpleResult> {
  if (!IdSchema.safeParse(commentId).success) return { ok: false, error: NOT_FOUND };
  try {
    const member = await requireMember();
    if (!member.ok) return member;

    const { data, error } = await adminClient().rpc('delete_event_comment', {
      p_profile_id: member.profileId,
      p_comment_id: commentId,
    });
    if (error) throw error;
    const row = (data as Array<{ result: string; event_id: number | null }>)[0];
    if (row?.result !== 'deleted') return { ok: false, error: NOT_FOUND };

    await revalidateEventPage(row.event_id!, 'deleteEventComment');
    return { ok: true };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'deleteEventComment' } });
    return { ok: false, error: FAILED };
  }
}

/** いいねを付ける (liked: true) か外す (false)。押し直しても同じ結果になる */
export async function setEventCommentLike(
  commentId: number,
  liked: boolean
): Promise<SetEventCommentLikeResult> {
  if (!IdSchema.safeParse(commentId).success || typeof liked !== 'boolean') {
    return { ok: false, error: NOT_FOUND };
  }
  try {
    const member = await requireMember();
    if (!member.ok) return member;

    const { data, error } = await adminClient().rpc('set_event_comment_like', {
      p_profile_id: member.profileId,
      p_comment_id: commentId,
      p_liked: liked,
    });
    if (error) throw error;
    const row = (data as Array<{ result: string; like_count: number | null }>)[0];
    if (row?.result === 'own') return { ok: false, error: '自分のコメントには、いいねできません' };
    if (row?.result !== 'ok' || row.like_count === null) return { ok: false, error: NOT_FOUND };
    return { ok: true, liked, count: row.like_count };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'setEventCommentLike' } });
    return { ok: false, error: FAILED };
  }
}

/**
 * コメントを通報する。未ログインでもできる。同じ人が何度送っても結果は同じ (受け付けました)。
 * 新しく入った通報だけ Slack で知らせ、自動で非表示にした時は企画のページを作り直す
 */
export async function reportEventComment(
  commentId: number,
  reasonCode: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const reason = z.enum(EVENT_COMMENT_REPORT_REASONS).safeParse(reasonCode);
  if (!IdSchema.safeParse(commentId).success || !reason.success) {
    return { ok: false, error: '通報の理由を選んでください' };
  }
  try {
    const db = adminClient();
    const member = await getCurrentMember();
    const reporter = member.ok
      ? { profileId: member.profileId, deviceId: null }
      : { profileId: null, deviceId: await reporterDeviceId() };

    const { data, error } = await db.rpc('submit_event_comment_report', {
      p_comment_id: commentId,
      p_reason_code: reason.data,
      p_reporter_profile_id: reporter.profileId,
      p_reporter_device_id: reporter.deviceId,
    });
    if (error) throw error;
    const row = (
      data as Array<{ result: string; auto_hidden: boolean; event_id: number | null }>
    )[0];
    if (row?.result === 'not_found') {
      return {
        ok: false,
        error: 'このコメントは通報できません (消されたか、表示をやめた可能性があります)',
      };
    }
    if (row?.result === 'accepted') {
      after(() =>
        notifyAboutEventComment({ notifier: getReviewNotifier(), db }, commentId, comment => ({
          type: 'event_comment_reported',
          comment,
          reasonCode: reason.data,
          autoHidden: row.auto_hidden,
        }))
      );
      if (row.auto_hidden && row.event_id !== null) {
        await revalidateEventPage(row.event_id, 'reportEventComment');
      }
    }
    return { ok: true };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'reportEventComment' } });
    return { ok: false, error: FAILED };
  }
}

/** 一覧の続き (「もっと見る」・並べ替え)。誰でも読める */
export async function loadEventComments(
  eventId: number,
  sort: string,
  offset: number
): Promise<LoadResult<EventCommentPage>> {
  const parsedSort = z.enum(EVENT_COMMENT_SORTS).safeParse(sort);
  if (
    !IdSchema.safeParse(eventId).success ||
    !parsedSort.success ||
    !OffsetSchema.safeParse(offset).success
  ) {
    return { ok: false, error: '読み込めませんでした' };
  }
  try {
    return {
      ok: true,
      data: await fetchEventComments(createPublicClient(), eventId, parsedSort.data, offset),
    };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'loadEventComments' } });
    return { ok: false, error: '読み込めませんでした。時間をおいて、もう一度お試しください' };
  }
}

/** 「返信をすべて見る」。誰でも読める */
export async function loadEventCommentReplies(
  parentId: number
): Promise<LoadResult<EventCommentReply[]>> {
  if (!IdSchema.safeParse(parentId).success) return { ok: false, error: '読み込めませんでした' };
  try {
    return {
      ok: true,
      data: await fetchEventCommentReplies(createPublicClient(), [parentId], 200),
    };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'loadEventCommentReplies' } });
    return { ok: false, error: '読み込めませんでした。時間をおいて、もう一度お試しください' };
  }
}

/**
 * 企画のページの閲覧者の状態 (いいねした物・自分の物・自分の非表示のコメント)。ページは ISR のまま描き、
 * マウントの後に島が取る (「参考になった」と同じ)
 */
export async function getEventCommentViewerState(
  eventId: number
): Promise<EventCommentViewerState> {
  try {
    if (!IdSchema.safeParse(eventId).success) return emptyEventCommentViewerState('unknown');
    const member = await getCurrentMember();
    if (!member.ok) return emptyEventCommentViewerState(memberRedirect(member.reason));
    const state = await fetchEventCommentViewerState(adminClient(), member.profileId, eventId);
    return { viewer: 'member', ...state };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'getEventCommentViewerState' } });
    return emptyEventCommentViewerState('unknown');
  }
}

/** マイページの「自分のコメント」の続き (「もっと見る」) */
export async function loadMyEventComments(
  offset: number
): Promise<LoadResult<MyEventCommentPage> | NeedsMember> {
  if (!OffsetSchema.safeParse(offset).success)
    return { ok: false, error: '読み込めませんでした' };
  try {
    const member = await requireMember();
    if (!member.ok) return member;
    return { ok: true, data: await fetchMyEventComments(adminClient(), member.profileId, offset) };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: 'loadMyEventComments' } });
    return { ok: false, error: '読み込めませんでした。時間をおいて、もう一度お試しください' };
  }
}
