import 'server-only';

import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import { env } from '@/lib/env';
import { createPublicClient, hasPublicSupabaseCredentials } from '@/lib/supabase/public';
import { toAvatarView } from '@revolution/reviews/avatar/view';
import { publicMediaBaseUrl } from '@revolution/reviews/photos/public';
import {
  EVENT_COMMENT_PAGE_SIZE,
  EVENT_COMMENT_REPLY_PREVIEW,
  type EventCommentSort,
} from '@revolution/schemas/event-comment';

import type {
  EventComment,
  EventCommentAuthor,
  EventCommentPage,
  EventCommentReply,
  EventCommentViewerState,
  MyEventComment,
  MyEventCommentPage,
} from './comment-types';

/**
 * 企画のコメントの読み取り (migration 0037 の関数)。関数の返り値を zod で確かめ、画面向けの形に直す。
 *
 * - 一覧・返信・件数は、公開のクライアント (anon) で読める。消した・非表示のコメントの本文と書いた人は、
 *   関数が伏せて返す (返信が残っている時だけ、置き換えの表示の行が来る)
 * - 会員ごとの物 (閲覧者の状態・自分のコメント) は、サーバーが会員を確かめてから service role で読む
 *
 * 型は `./comment-types.ts` に置く (ブラウザの部品からも読むため。このファイルは server-only)
 */

const authorColumns = {
  author_name: z.string().nullable(),
  author_username: z.string().nullable(),
  author_avatar_key: z.string().nullable(),
  author_public_profile: z.boolean(),
};

const CommentRowSchema = z.object({
  id: z.number(),
  state: z.enum(['visible', 'deleted', 'hidden']),
  body: z.string().nullable(),
  created_at: z.string(),
  edited: z.boolean(),
  like_count: z.number(),
  reply_count: z.number(),
  ...authorColumns,
  total_count: z.number(),
});

const ReplyRowSchema = z.object({
  id: z.number(),
  parent_id: z.number(),
  body: z.string(),
  created_at: z.string(),
  edited: z.boolean(),
  like_count: z.number(),
  ...authorColumns,
});

const ViewerRowSchema = z.object({
  comment_id: z.number(),
  parent_id: z.number().nullable(),
  liked: z.boolean(),
  own: z.boolean(),
  hidden: z.boolean(),
  hidden_body: z.string().nullable(),
  created_at: z.string(),
});

const MyRowSchema = z.object({
  id: z.number(),
  parent_id: z.number().nullable(),
  body: z.string(),
  created_at: z.string(),
  edited: z.boolean(),
  hidden: z.boolean(),
  like_count: z.number(),
  reply_count: z.number(),
  event_id: z.number(),
  event_name: z.string(),
  event_category_slug: z.string(),
  reply_to_name: z.string().nullable(),
  total_count: z.number(),
});

export function toAuthor(row: {
  author_name: string | null;
  author_username: string | null;
  author_avatar_key: string | null;
  author_public_profile: boolean;
}): EventCommentAuthor {
  // 画像は配信側の URL にして渡す (基点はサーバーの env にしか無い)。基点が無ければ頭文字にする
  const mediaBaseUrl = publicMediaBaseUrl(env.REVIEW_PUBLIC_MEDIA_BASE_URL);
  return {
    // 退会した会員は null (画面では「退会済みユーザー」)
    name: row.author_name,
    username: row.author_username,
    avatar:
      mediaBaseUrl && row.author_avatar_key
        ? toAvatarView(mediaBaseUrl, row.author_avatar_key)
        : null,
    hasPublicProfile: row.author_public_profile,
  };
}

function toReply(row: z.infer<typeof ReplyRowSchema>): EventCommentReply {
  return {
    id: row.id,
    parentId: row.parent_id,
    body: row.body,
    createdAt: row.created_at,
    edited: row.edited,
    likeCount: row.like_count,
    author: toAuthor(row),
  };
}

/**
 * 企画のコメントの 1 ページと、その返信の最初の数件 (古い順)。total = 並べられるコメントの数
 * (返信を除く。「もっと見る (残り N 件)」)。
 * 読み飛ばす件数で数えるので、前のページを読んだ後に書かれたコメントやいいねの数の変化で、ページの境がずれる
 * (最初のページは ISR で最大 2 分古い)。呼ぶ側は、もう出しているコメントを ID で除いてから足す
 */
export async function fetchEventComments(
  db: SupabaseClient,
  eventId: number,
  sort: EventCommentSort,
  offset = 0
): Promise<EventCommentPage> {
  const { data, error } = await db.rpc('list_event_comments', {
    p_event_id: eventId,
    p_sort: sort,
    p_limit: EVENT_COMMENT_PAGE_SIZE,
    p_offset: offset,
  });
  if (error) throw error;
  const rows = z.array(CommentRowSchema).parse(data ?? []);
  const withReplies = rows.filter(row => row.reply_count > 0).map(row => row.id);
  const replies =
    withReplies.length > 0
      ? await fetchEventCommentReplies(db, withReplies, EVENT_COMMENT_REPLY_PREVIEW)
      : [];

  const comments: EventComment[] = rows.map(row => ({
    id: row.id,
    state: row.state,
    body: row.body,
    createdAt: row.created_at,
    edited: row.edited,
    likeCount: row.like_count,
    replyCount: row.reply_count,
    author: row.state === 'visible' ? toAuthor(row) : null,
    replies: replies.filter(reply => reply.parentId === row.id),
  }));
  // 最後のページの先を読んだ時は行が無く、件数も来ない。読み飛ばした数を件数とする (「もっと見る」を閉じる)
  return { comments, total: rows[0]?.total_count ?? offset };
}

/**
 * 企画のページに描く最初のページ (新しい順) と見出しの件数。公開のクライアントで読む (ページは ISR のまま)。
 * 資格情報の無いビルド (CI の Build Apps) では 0 件。読めなかった時は null (Sentry に残し、ページの残りは
 * 出す。島がマウントの後に読み直す)
 */
export async function fetchEventCommentsForPage(
  eventId: number
): Promise<{ page: EventCommentPage; count: number } | null> {
  if (!hasPublicSupabaseCredentials()) return { page: { comments: [], total: 0 }, count: 0 };
  try {
    const db = createPublicClient();
    const [page, count] = await Promise.all([
      fetchEventComments(db, eventId, 'new'),
      fetchEventCommentCount(db, eventId),
    ]);
    return { page, count };
  } catch (error) {
    Sentry.captureException(error, { tags: { page: 'event', part: 'comments' } });
    return null;
  }
}

/** 返信 (見える物だけ) を、返信先ごとに古い順に limitPerParent 件まで */
export async function fetchEventCommentReplies(
  db: SupabaseClient,
  parentIds: number[],
  limitPerParent: number
): Promise<EventCommentReply[]> {
  const { data, error } = await db.rpc('list_event_comment_replies', {
    p_parent_ids: parentIds,
    p_limit_per_parent: limitPerParent,
  });
  if (error) throw error;
  return z
    .array(ReplyRowSchema)
    .parse(data ?? [])
    .map(toReply);
}

/** 見出しの件数 (見えるコメントと返信の合計) */
export async function fetchEventCommentCount(db: SupabaseClient, eventId: number): Promise<number> {
  const { data, error } = await db.rpc('count_event_comments', { p_event_id: eventId });
  if (error) throw error;
  return z.number().parse(data);
}

/** 閲覧者の状態 (service role。profileId はサーバーが確かめた会員) */
export async function fetchEventCommentViewerState(
  db: SupabaseClient,
  profileId: string,
  eventId: number
): Promise<Omit<EventCommentViewerState, 'viewer'>> {
  const { data, error } = await db.rpc('get_event_comment_viewer_state', {
    p_profile_id: profileId,
    p_event_id: eventId,
  });
  if (error) throw error;
  const rows = z.array(ViewerRowSchema).parse(data ?? []);
  return {
    liked: rows.filter(row => row.liked).map(row => row.comment_id),
    own: rows.filter(row => row.own).map(row => row.comment_id),
    ownHidden: rows
      .filter(row => row.own && row.hidden && row.hidden_body !== null)
      .map(row => ({
        id: row.comment_id,
        parentId: row.parent_id,
        body: row.hidden_body!,
        createdAt: row.created_at,
      })),
  };
}

/** マイページの「自分のコメント」(service role。profileId はサーバーが確かめた会員) */
export async function fetchMyEventComments(
  db: SupabaseClient,
  profileId: string,
  offset = 0
): Promise<MyEventCommentPage> {
  const { data, error } = await db.rpc('list_my_event_comments', {
    p_profile_id: profileId,
    p_limit: EVENT_COMMENT_PAGE_SIZE,
    p_offset: offset,
  });
  if (error) throw error;
  const rows = z.array(MyRowSchema).parse(data ?? []);
  const comments: MyEventComment[] = rows.map(row => ({
    id: row.id,
    parentId: row.parent_id,
    body: row.body,
    createdAt: row.created_at,
    edited: row.edited,
    hidden: row.hidden,
    likeCount: row.like_count,
    replyCount: row.reply_count,
    event: {
      id: row.event_id,
      name: row.event_name,
      primaryCategory: { slug: row.event_category_slug },
    },
    replyToName: row.reply_to_name,
  }));
  // 最後のページの先を読んだ時は行が無く、件数も来ない。読み飛ばした数を件数とする (「もっと見る」を閉じる)
  return { comments, total: rows[0]?.total_count ?? offset };
}
