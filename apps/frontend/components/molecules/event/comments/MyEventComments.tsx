'use client';

/**
 * マイページの「自分のコメント」(Figma SP `333:1565`・PC `337:3518`)。
 *
 * - 企画へのリンク・時刻・返信なら返信先・本文・いいねと返信の数・編集と削除を並べる
 * - 非表示 (通報を受けて本人以外に見えていない) のコメントは、印を付けて削除だけにする (直せない)
 * - 最初の 10 件はサーバーが読んで渡し、「もっと見る」で続きを読む。直す・消すはその場で反映する
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { deleteEventComment, editEventComment, loadMyEventComments } from '@/actions/event-comment';
import { goToLogin, goToOnboarding } from '@/lib/auth/client-redirect';
import type { MyEventComment, MyEventCommentPage } from '@/lib/event/comment-types';
import { formatCommentTime, remainingComments } from '@/lib/event/comment-view';
import { getEventUrl } from '@/lib/event/event-url';
import { WITHDRAWN_AUTHOR_NAME } from '@/lib/reviews/author';

import { CommentComposer } from './CommentComposer';

/** セッションが切れた・プロフィールが無い時は、ログインか登録の画面へ送る (戻り先はこのページ) */
function redirectIfNeeded(result: object) {
  if (!('needs' in result)) return;
  if (result.needs === 'login') goToLogin();
  else if (result.needs === 'onboarding') goToOnboarding();
}

export function MyEventComments({ initial }: { initial: MyEventCommentPage }) {
  const [comments, setComments] = useState(initial.comments);
  const [read, setRead] = useState(initial.comments.length);
  const [total, setTotal] = useState(initial.total);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => setNow(Date.now()), []);

  async function loadMore() {
    setLoading(true);
    setError(null);
    try {
      const result = await loadMyEventComments(read);
      if (!result.ok) {
        redirectIfNeeded(result);
        setError(result.error);
        return;
      }
      setComments(current => {
        const shown = new Set(current.map(comment => comment.id));
        return [...current, ...result.data.comments.filter(comment => !shown.has(comment.id))];
      });
      // 読み込みの間に消した分を上書きしないよう、今の値に足す
      setRead(current => current + result.data.comments.length);
      setTotal(result.data.total);
    } catch {
      setError('読み込めませんでした。時間をおいて、もう一度お試しください');
    } finally {
      setLoading(false);
    }
  }

  const remaining = remainingComments(total, read);

  return (
    <>
      <h2
        id="own-comments"
        className="font-display scroll-mt-6 text-xl text-ink-strong md:text-2xl"
      >
        自分のコメント
        <span className="font-numeric ml-2 text-sm text-ink-muted tabular-nums">{total}</span>
      </h2>
      {comments.length === 0 && total === 0 ? (
        <div className="mt-6 rounded-xl bg-bg-tinted px-4 py-5 text-center">
          <p className="text-sm font-bold text-ink-strong">まだコメントはありません</p>
          <p className="mt-1 text-[13px] text-ink-muted">企画のページから、気軽に書けます</p>
        </div>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {comments.map(comment => (
            <li key={comment.id}>
              <MyCommentItem
                comment={comment}
                now={now}
                onEdited={body =>
                  setComments(current =>
                    current.map(item =>
                      item.id === comment.id ? { ...item, body, edited: true } : item
                    )
                  )
                }
                onDeleted={() => {
                  setComments(current => current.filter(item => item.id !== comment.id));
                  setTotal(count => Math.max(0, count - 1));
                  setRead(count => Math.max(0, count - 1));
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-status-cancelled">
          {error}
        </p>
      )}
      {remaining > 0 && (
        <button
          type="button"
          onClick={loadMore}
          disabled={loading}
          className="mt-3 w-full rounded-xl border border-(--line-soft) bg-white py-3 text-sm font-bold text-ink-body hover:bg-muted disabled:opacity-60"
        >
          {loading ? '読み込んでいます…' : 'もっと見る'}
        </button>
      )}
    </>
  );
}

function MyCommentItem(props: {
  comment: MyEventComment;
  now: number | null;
  onEdited: (body: string) => void;
  onDeleted: () => void;
}) {
  const { comment } = props;
  const [mode, setMode] = useState<'view' | 'editing' | 'confirmDelete'>('view');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isReply = comment.parentId !== null;

  async function onDelete() {
    setDeleting(true);
    setError(null);
    try {
      const result = await deleteEventComment(comment.id);
      if (result.ok) {
        props.onDeleted();
        return;
      }
      redirectIfNeeded(result);
      setError(result.error);
    } catch {
      setError('削除できませんでした。通信を確かめて、もう一度お試しください');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <article
      data-testid="own-comment-item"
      className="flex flex-col gap-2 rounded-2xl border border-(--line-soft) bg-white px-4 py-4"
    >
      <header className="flex items-baseline gap-2">
        <Link
          href={getEventUrl(comment.event)}
          className="min-w-0 truncate text-sm font-bold text-primary-700 hover:underline"
        >
          {comment.event.name} →
        </Link>
        <span className="ml-auto shrink-0 text-xs text-ink-muted">
          <time dateTime={comment.createdAt}>
            {formatCommentTime(comment.createdAt, props.now)}
          </time>
          {comment.edited && ' ・編集済み'}
        </span>
      </header>
      {isReply && (
        <p className="text-xs text-ink-muted">
          {comment.replyToName ?? WITHDRAWN_AUTHOR_NAME} さんへの返信
        </p>
      )}
      {comment.hidden && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-warning-ink">
          <span className="rounded-md bg-warning-surface px-2 py-0.5 font-bold">非表示</span>
          通報を受けて、あなた以外には見えていません
        </p>
      )}
      {mode === 'editing' ? (
        <CommentComposer
          label="コメントの編集"
          submitLabel="保存する"
          initialBody={comment.body}
          autoFocus
          onCancel={() => setMode('view')}
          onSubmit={async next => {
            const result = await editEventComment(comment.id, next);
            if (result.ok) {
              props.onEdited(result.body);
              setMode('view');
              return { ok: true };
            }
            redirectIfNeeded(result);
            return { ok: false, error: result.error };
          }}
        />
      ) : (
        <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink-body">
          {comment.body}
        </p>
      )}
      <p className="font-numeric text-xs text-ink-muted tabular-nums">
        ♡ {comment.likeCount}
        {!isReply && ` ・ 返信 ${comment.replyCount}`}
      </p>
      {mode === 'confirmDelete' ? (
        <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
          <span className="font-normal text-ink-body">削除しますか？</span>
          <button
            type="button"
            onClick={onDelete}
            disabled={deleting}
            className="text-status-cancelled hover:underline disabled:opacity-50"
          >
            {deleting ? '削除しています…' : '削除する'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('view');
              setError(null);
            }}
            disabled={deleting}
            className="text-ink-muted hover:underline"
          >
            やめる
          </button>
        </div>
      ) : (
        mode === 'view' && (
          <div className="flex items-center gap-4 text-xs font-bold">
            {/* 非表示のコメントは直せない (消すことはできる) */}
            {!comment.hidden && (
              <button
                type="button"
                onClick={() => setMode('editing')}
                className="text-primary-700 hover:underline"
              >
                編集
              </button>
            )}
            <button
              type="button"
              onClick={() => setMode('confirmDelete')}
              aria-label={`${comment.event.name}へのコメントを削除`}
              className="text-ink-muted hover:underline"
            >
              削除
            </button>
          </div>
        )
      )}
      {error && (
        <p role="alert" className="text-xs text-status-cancelled">
          {error}
        </p>
      )}
    </article>
  );
}
