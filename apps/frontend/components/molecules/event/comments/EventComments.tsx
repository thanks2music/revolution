'use client';

/**
 * 企画のページのコメントの欄 (Figma SP `328:2154`・PC `334:3698`、状態 `332:1515`)。
 *
 * - 最初の 10 件と件数はサーバーが公開のクライアントで読んで渡す (ページは ISR のまま)。並べ替えと
 *   「もっと見る」は Server Action で読む。読み飛ばす件数で数えるので、もう出している物は ID で除いて足す
 * - 書いたコメントは、ページを作り直すのを待たずに一覧の先頭に足す (返信はその返信先の最後)
 * - 消したコメントは、返信が残っていれば「削除されました」に置き換え、無ければ一覧から外す
 * - 自分の非表示のコメントは、本人にだけ本文と印を出す (一覧に来ない物は先頭に出す)
 */

import { useEffect, useEffectEvent, useRef, useState } from 'react';

import {
  loadEventCommentReplies,
  loadEventComments,
  postEventComment,
} from '@/actions/event-comment';
import type {
  EventComment,
  EventCommentPage,
  EventCommentReply,
  NewEventComment,
} from '@/lib/event/comment-types';
import {
  EVENT_COMMENTS_ANCHOR,
  mergeCommentPages,
  remainingComments,
} from '@/lib/event/comment-view';
import { WITHDRAWN_AUTHOR_NAME } from '@/lib/reviews/author';
import {
  EVENT_COMMENT_DAILY_LIMIT,
  EVENT_COMMENT_MAX_CHARS,
  type EventCommentSort,
} from '@revolution/schemas/event-comment';

import { CommentComposer, type ComposerResult } from './CommentComposer';
import { CommentItem, CommentPlaceholder, HiddenOwnFrame } from './CommentItem';
import { CommentsProvider, redirectForMember, useComments } from './CommentsContext';

const SORTS: ReadonlyArray<{ key: EventCommentSort; label: string }> = [
  { key: 'new', label: '新しい順' },
  { key: 'likes', label: 'いいねが多い順' },
];

const LOAD_FAILED = 'コメントを読み込めませんでした。時間をおいて、もう一度お試しください';

export function EventComments(props: {
  eventId: number;
  /** サーバーで読んだ最初のページ (新しい順) と件数。読めなかった時は null (マウントの後に読み直す) */
  initial: { page: EventCommentPage; count: number } | null;
  className?: string;
}) {
  return (
    <CommentsProvider eventId={props.eventId} initialCount={props.initial?.count ?? null}>
      <CommentsSection initialPage={props.initial?.page ?? null} className={props.className} />
    </CommentsProvider>
  );
}

/** 書いて返ってきたコメントを、一覧の形にする */
function toListComment(comment: NewEventComment): EventComment {
  return {
    id: comment.id,
    state: 'visible',
    body: comment.body,
    createdAt: comment.createdAt,
    edited: comment.edited,
    likeCount: comment.likeCount,
    replyCount: 0,
    author: comment.author,
    replies: [],
  };
}

/** 書く・返信するの共通の処理。結果を書く欄の形にする */
function usePost() {
  const ctx = useComments();
  return async (
    body: string,
    parentId: number | null,
    onAdded: (comment: NewEventComment) => void
  ): Promise<ComposerResult> => {
    const result = await postEventComment({ eventId: ctx.eventId, body, parentId });
    if (result.ok) {
      ctx.markPosted(result.comment.id);
      onAdded(result.comment);
      return { ok: true };
    }
    if ('needs' in result) {
      redirectForMember(result.needs);
      return { ok: false, error: result.error };
    }
    if (result.reason === 'too_soon') {
      return { ok: false, error: result.error, retryAfterSeconds: result.retryAfterSeconds };
    }
    if (result.reason === 'daily_limit') ctx.setDailyLimitReached();
    return { ok: false, error: result.error };
  };
}

function CommentsSection(props: { initialPage: EventCommentPage | null; className?: string }) {
  const ctx = useComments();
  const post = usePost();
  const [sort, setSort] = useState<EventCommentSort>('new');
  const [comments, setComments] = useState<EventComment[]>(props.initialPage?.comments ?? []);
  // サーバーから読んだ行の数 (「もっと見る」の読み飛ばす数)。書いて足した物は数えない
  const [read, setRead] = useState(props.initialPage?.comments.length ?? 0);
  const [total, setTotal] = useState(props.initialPage?.total ?? 0);
  const [added, setAdded] = useState<EventComment[]>([]);
  const [loading, setLoading] = useState(props.initialPage === null);
  const [error, setError] = useState<string | null>(null);
  // 失敗した読み込み (再試行で同じ物を読み直す)。並べ替えに失敗した時は sort が前のままなので、ここで選んだ並びを覚える。
  // 「もっと見る」なら、再試行の時の read から読む (間に消した分を数え直すため)
  const [failed, setFailed] = useState<{ sort: EventCommentSort; more: boolean } | null>(null);
  // 一覧を読み直した回数。スレッドの key に入れ、読み直した時に返信の state を捨てる (props と食い違わないように)
  const [generation, setGeneration] = useState(0);
  // 何も出さなくなったスレッド (消して、返信も残っていない)。空の案内を出すかに使う
  const [goneIds, setGoneIds] = useState<ReadonlySet<number>>(() => new Set());

  async function load(nextSort: EventCommentSort, offset: number) {
    setLoading(true);
    setError(null);
    setFailed(null);
    const request = { sort: nextSort, more: offset !== 0 };
    try {
      const result = await loadEventComments(ctx.eventId, nextSort, offset);
      if (!result.ok) {
        setError(result.error);
        setFailed(request);
        return;
      }
      setComments(current =>
        offset === 0 ? result.data.comments : mergeCommentPages(current, result.data.comments)
      );
      if (offset === 0) setGeneration(current => current + 1);
      // 読み込みの間に消した分 (removedFromList) を上書きしないよう、今の値に足す
      setRead(current => (offset === 0 ? 0 : current) + result.data.comments.length);
      setTotal(result.data.total);
      setSort(nextSort);
    } catch {
      setError(LOAD_FAILED);
      setFailed(request);
    } finally {
      setLoading(false);
    }
  }

  // サーバーで読めなかった時は、マウントの後に読み直す (最初の 1 回だけ)
  const loadFirstPage = useEffectEvent(() => void load('new', 0));
  const needsFirstPage = props.initialPage === null;
  useEffect(() => {
    if (needsFirstPage) loadFirstPage();
  }, [needsFirstPage]);

  // 読んだ一覧の、返信の無いコメントを消した。サーバーの一覧から 1 行減るので、読み飛ばす数と総数も 1 つ減らす
  // (減らさないと「もっと見る」で 1 件が読み飛ばされる)
  function removedFromList() {
    setRead(current => Math.max(0, current - 1));
    setTotal(current => Math.max(0, current - 1));
  }

  const listed = new Set(comments.map(comment => comment.id));
  // 消した物も渡す (返信が付いていれば置き換えの表示を出し、無ければ CommentThread が何も出さない)
  const newOnes = added.filter(comment => !listed.has(comment.id));
  // 一覧に来ない自分の非表示のコメント (返信が無いと一覧に来ない)。返信の物は返信先の下に出す
  const hiddenOwn = (ctx.viewer?.ownHidden ?? []).filter(
    item => item.parentId === null && !listed.has(item.id) && !ctx.isDeleted(item.id)
  );
  const remaining = remainingComments(total, read);
  // どのスレッドも何も出しておらず、続きも無ければ、空の案内を出す (返信が残る間は、消したコメントも置き換えの表示を出す)
  const empty =
    remaining === 0 &&
    comments.every(comment => goneIds.has(comment.id)) &&
    newOnes.every(comment => goneIds.has(comment.id)) &&
    hiddenOwn.length === 0;

  function threadGoneChange(id: number, gone: boolean) {
    setGoneIds(current => {
      if (current.has(id) === gone) return current;
      const next = new Set(current);
      if (gone) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <section
      id={EVENT_COMMENTS_ANCHOR}
      aria-labelledby="event-comments-heading"
      data-testid="event-comments"
      className={`flex scroll-mt-24 flex-col gap-4 ${props.className ?? ''}`}
    >
      <div>
        <h2
          id="event-comments-heading"
          className="flex items-baseline gap-2 font-display text-2xl font-bold text-ink-strong"
        >
          コメント
          <span
            className="font-numeric text-sm font-normal text-ink-muted tabular-nums"
            data-testid="event-comments-count"
          >
            {ctx.count === null ? '' : `${ctx.count}件`}
          </span>
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          行ったかどうかは問いません。この企画について気軽にどうぞ
        </p>
      </div>

      <ComposerArea
        onSubmit={body =>
          post(body, null, comment => setAdded(current => [toListComment(comment), ...current]))
        }
      />

      <div role="group" aria-label="並べ替え" className="flex gap-2">
        {SORTS.map(tab => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={sort === tab.key}
            disabled={loading}
            onClick={() => tab.key !== sort && void load(tab.key, 0)}
            className={`rounded-full border px-4 py-1.5 text-sm transition-colors ${
              sort === tab.key
                ? 'border-primary-600 bg-primary-50 font-bold text-primary-700'
                : 'border-(--line-soft) bg-white text-ink-body hover:bg-muted'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {empty && !loading && !error && (
        <div className="rounded-xl bg-bg-tinted px-4 py-5 text-center">
          <p className="text-sm font-bold text-ink-strong">まだコメントはありません</p>
          <p className="mt-1 text-[13px] text-ink-muted">最初のコメントを書いてみませんか？</p>
        </div>
      )}

      <ul className="flex flex-col gap-5" aria-busy={loading}>
        {hiddenOwn.map(item => (
          <li key={item.id}>
            <HiddenOwnFrame>
              <CommentItem
                comment={{ ...item, author: null, edited: false, likeCount: 0 }}
                hiddenOwn
              />
            </HiddenOwnFrame>
          </li>
        ))}
        {/* この画面で書いた物は読み直しで作り直さない (返信の state はここにしか無い) */}
        {newOnes.map(comment => (
          <CommentThread key={comment.id} comment={comment} onGoneChange={threadGoneChange} />
        ))}
        {comments.map(comment => (
          <CommentThread
            key={`${generation}:${comment.id}`}
            comment={comment}
            onGoneChange={threadGoneChange}
            onRemoved={removedFromList}
          />
        ))}
      </ul>

      {error && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-status-cancelled">
            {error}
          </p>
          <button
            type="button"
            disabled={loading}
            onClick={() => failed && void load(failed.sort, failed.more ? read : 0)}
            className="text-sm font-bold text-primary-700 hover:underline disabled:opacity-60"
          >
            もう一度読み込む
          </button>
        </div>
      )}
      {loading && <p className="text-sm text-ink-muted">読み込んでいます…</p>}
      {!loading && remaining > 0 && (
        <button
          type="button"
          onClick={() => void load(sort, read)}
          className="w-full rounded-xl border border-(--line-soft) bg-white py-3 text-sm font-bold text-ink-body hover:bg-muted"
        >
          もっと見る (残り {remaining}件)
        </button>
      )}
    </section>
  );
}

/** 一覧の上の、書く欄 (未ログインはログインへの誘い、1 日の上限に達したら案内) */
function ComposerArea(props: { onSubmit: (body: string) => Promise<ComposerResult> }) {
  const ctx = useComments();
  const viewer = ctx.viewer?.viewer;

  if (viewer === 'login' || viewer === 'onboarding') {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-(--line-soft) bg-bg-tinted px-4 py-5">
        <p className="text-[15px] font-bold text-ink-strong">
          {viewer === 'login'
            ? 'ログインすると、コメントを書けます'
            : 'プロフィールを登録すると、コメントを書けます'}
        </p>
        <button
          type="button"
          onClick={() => redirectForMember(viewer)}
          className="rounded-full bg-primary-strong px-5 py-2 text-sm font-bold text-white hover:bg-primary-strong-hover"
        >
          {viewer === 'login' ? 'ログイン / 会員登録' : 'プロフィールを登録する'}
        </button>
      </div>
    );
  }
  if (ctx.dailyLimitReached) {
    return (
      <div role="status" className="rounded-xl bg-warning-surface px-4 py-3.5">
        <p className="text-[15px] font-bold text-warning-ink">今日はこれ以上コメントできません</p>
        <p className="mt-1 text-[13px] text-warning-ink">
          コメントと返信は、1日に{EVENT_COMMENT_DAILY_LIMIT}件までです。明日またお待ちしています
        </p>
      </div>
    );
  }
  return (
    <CommentComposer
      label="コメント"
      placeholder={`この企画についてコメントする (${EVENT_COMMENT_MAX_CHARS}字まで)`}
      submitLabel="投稿する"
      onSubmit={props.onSubmit}
    />
  );
}

/** コメント 1 件と、その返信・返信の欄・「返信をすべて見る」 */
function CommentThread({
  comment,
  onGoneChange,
  onRemoved,
}: {
  comment: EventComment;
  /** 何も出さないか (マウントした時と、変わった時に知らせる。読み直しで返信付きで戻ることもある) */
  onGoneChange: (id: number, gone: boolean) => void;
  /** サーバーの一覧から読んだコメントで、消した結果、一覧から外れた時 */
  onRemoved?: () => void;
}) {
  const ctx = useComments();
  const post = usePost();
  const [replies, setReplies] = useState<EventCommentReply[]>(comment.replies);
  const [expanded, setExpanded] = useState(false);
  const [replying, setReplying] = useState(false);
  const [loadingReplies, setLoadingReplies] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  const shown = replies.filter(reply => !ctx.isDeleted(reply.id));
  const shownIds = new Set(shown.map(reply => reply.id));
  const hiddenOwnReplies = (ctx.viewer?.ownHidden ?? []).filter(
    item => item.parentId === comment.id && !shownIds.has(item.id) && !ctx.isDeleted(item.id)
  );
  // まだ読んでいない返信 (「返信をすべて見る」で開く)。見える返信の数は、それと出している数の和
  // (この画面で書いた返信を足し、消した返信を引いた数になる)
  const unread = expanded ? 0 : Math.max(0, comment.replyCount - comment.replies.length);
  const replyTotal = unread + shown.length;
  const hasReplies = shown.length + hiddenOwnReplies.length + unread > 0;

  const hiddenBody = ctx.ownHiddenBody(comment.id);
  const deleted = comment.state === 'deleted' || ctx.isDeleted(comment.id);
  // 一覧に来た時は見えていたが、その後に非表示になった自分のコメントも、本人には本文と印を出す
  const hiddenForMe = !deleted && hiddenBody !== null;
  const hiddenForOthers = !deleted && !hiddenForMe && comment.state === 'hidden';
  const parentName = comment.author ? (comment.author.name ?? WITHDRAWN_AUTHOR_NAME) : '';

  // 返信も無く消えた・非表示のコメントは、何も出さない。この画面で消して (本文か、最後の返信を消して) そうなった時は、
  // サーバーの一覧からも外れるので、一覧の側に知らせる (1 回だけ)
  const gone = (deleted || hiddenForOthers) && !hasReplies;
  const goneAtFirst = useRef(gone);
  const notifyGone = useEffectEvent((isGone: boolean) => {
    onGoneChange(comment.id, isGone);
    if (isGone && !goneAtFirst.current) {
      goneAtFirst.current = true;
      onRemoved?.();
    }
  });
  useEffect(() => {
    notifyGone(gone);
  }, [gone]);
  if (gone) return null;

  async function expand() {
    setLoadingReplies(true);
    setReplyError(null);
    try {
      const result = await loadEventCommentReplies(comment.id);
      if (!result.ok) {
        setReplyError(result.error);
        return;
      }
      // この画面で書いた返信が、まだ読んだ物に無ければ残す
      setReplies(current => {
        const loaded = new Set(result.data.map(reply => reply.id));
        return [...result.data, ...current.filter(reply => !loaded.has(reply.id))];
      });
      setExpanded(true);
    } catch {
      setReplyError(LOAD_FAILED);
    } finally {
      setLoadingReplies(false);
    }
  }

  return (
    <li className="flex flex-col gap-3">
      {deleted || hiddenForOthers ? (
        <CommentPlaceholder state={deleted ? 'deleted' : 'hidden'} />
      ) : hiddenForMe ? (
        <HiddenOwnFrame>
          <CommentItem
            comment={{ ...comment, body: hiddenBody, author: comment.author }}
            hiddenOwn
            onDeleted={() => setReplying(false)}
          />
        </HiddenOwnFrame>
      ) : (
        <CommentItem
          comment={{ ...comment, body: comment.body ?? '' }}
          onReply={() => setReplying(true)}
          onDeleted={() => setReplying(false)}
        />
      )}

      {replying && !deleted && (
        <div className="pl-10">
          <CommentReplyComposer
            parentName={parentName}
            onCancel={() => setReplying(false)}
            onSubmit={body =>
              post(body, comment.id, reply => {
                setReplies(current => [...current, { ...reply, parentId: comment.id }]);
                setReplying(false);
              })
            }
          />
        </div>
      )}

      {(shown.length > 0 || hiddenOwnReplies.length > 0) && (
        <ul className="flex flex-col gap-4 pl-10">
          {shown.map(reply => {
            const body = ctx.ownHiddenBody(reply.id);
            return (
              <li key={reply.id}>
                {body !== null ? (
                  <HiddenOwnFrame>
                    <CommentItem comment={{ ...reply, body }} hiddenOwn />
                  </HiddenOwnFrame>
                ) : (
                  <CommentItem comment={reply} />
                )}
              </li>
            );
          })}
          {hiddenOwnReplies.map(item => (
            <li key={item.id}>
              <HiddenOwnFrame>
                <CommentItem
                  comment={{ ...item, author: null, edited: false, likeCount: 0 }}
                  hiddenOwn
                />
              </HiddenOwnFrame>
            </li>
          ))}
        </ul>
      )}

      {unread > 0 && (
        <button
          type="button"
          onClick={expand}
          disabled={loadingReplies}
          className="self-start pl-10 text-[13px] font-bold text-primary-700 hover:underline disabled:opacity-60"
        >
          {loadingReplies ? '読み込んでいます…' : `返信をすべて見る (${replyTotal}件)`}
        </button>
      )}
      {replyError && (
        <p role="alert" className="pl-10 text-xs text-status-cancelled">
          {replyError}
        </p>
      )}
    </li>
  );
}

function CommentReplyComposer(props: {
  parentName: string;
  onCancel: () => void;
  onSubmit: (body: string) => Promise<ComposerResult>;
}) {
  return (
    <CommentComposer
      label={`${props.parentName}さんへの返信`}
      placeholder={`${props.parentName}さんに返信 (${EVENT_COMMENT_MAX_CHARS}字まで)`}
      submitLabel="返信する"
      rows={2}
      autoFocus
      onCancel={props.onCancel}
      onSubmit={props.onSubmit}
    />
  );
}
