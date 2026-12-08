'use client';

/**
 * コメント 1 件 (返信も同じ形。Figma の部品 `329:1442`・状態 `332:1515`)。
 *
 * - 「…」: 自分のコメントは「編集」「削除」、非表示の自分のコメントは「削除」だけ、他の人のコメントは「通報する」。
 *   閲覧者の状態を読み終えるまでは出さない (自分のコメントに「通報する」を一瞬出さないため)
 * - 直すのはその場で (「編集中」→ 保存すると時刻の横に「編集済み」)。消すのはコメントの下で確かめてから
 * - いいねは他の人のコメントだけ押せる (自分のコメントは数だけ出す)。返信は返信には付けない (1 段だけ)
 */

import { HeartIcon, MoreHorizontalIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { deleteEventComment, editEventComment, reportEventComment } from '@/actions/event-comment';
import { Avatar } from '@/components/molecules/profile/Avatar';
import { ReportReasonDialog } from '@/components/molecules/reviews/ReportReasonDialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { EventCommentAuthor } from '@/lib/event/comment-types';
import { formatCommentTime } from '@/lib/event/comment-view';
import { WITHDRAWN_AUTHOR_NAME } from '@/lib/reviews/author';
import { EVENT_COMMENT_REPORT_REASON_LABELS } from '@revolution/reviews/labels';
import { EVENT_COMMENT_REPORT_REASONS } from '@revolution/schemas/event-comment';

import { CommentComposer } from './CommentComposer';
import { redirectForMember, useComments } from './CommentsContext';

const REPORT_REASONS = EVENT_COMMENT_REPORT_REASONS.map(code => ({
  code,
  label: EVENT_COMMENT_REPORT_REASON_LABELS[code],
}));

const REPORT_DONE =
  'ご協力ありがとうございます。運営が内容を確かめます。同じコメントに会員 3 人から通報があると、自動で表示を止めます';

/** 非表示の自分のコメントの書いた人 (本文は閲覧者の状態から来て、名前と画像は来ない) */
const SELF_NAME = 'あなた';

export type CommentItemData = {
  id: number;
  /** null は非表示の自分のコメント (「あなた」と出す) */
  author: EventCommentAuthor | null;
  body: string;
  createdAt: string;
  edited: boolean;
  likeCount: number;
};

export function CommentItem(props: {
  comment: CommentItemData;
  /** 非表示の自分のコメント (本人にだけ見えている。直せず、消すだけ) */
  hiddenOwn?: boolean;
  /** 返信の欄を開く (返信でないコメントだけ) */
  onReply?: () => void;
  /** 消した後 (一覧から外すか、置き換えの表示にする) */
  onDeleted: () => void;
  avatarSize?: number;
}) {
  const ctx = useComments();
  const { comment, hiddenOwn = false } = props;
  const [mode, setMode] = useState<'view' | 'editing' | 'confirmDelete'>('view');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const own = hiddenOwn || ctx.isOwn(comment.id);
  const editedBody = ctx.editedBody(comment.id);
  const body = editedBody ?? comment.body;
  const edited = comment.edited || editedBody !== undefined;
  const name = comment.author ? (comment.author.name ?? WITHDRAWN_AUTHOR_NAME) : SELF_NAME;
  const withdrawn = comment.author !== null && comment.author.name === null;

  async function onDelete() {
    setDeleting(true);
    setError(null);
    try {
      const result = await deleteEventComment(comment.id);
      if (result.ok) {
        ctx.markDeleted(comment.id, !hiddenOwn);
        props.onDeleted();
        return;
      }
      if ('needs' in result) redirectForMember(result.needs);
      setError(result.error);
    } catch {
      setError('削除できませんでした。通信を確かめて、もう一度お試しください');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <article className="flex gap-2.5" data-testid="event-comment" data-comment-id={comment.id}>
      <Avatar
        name={comment.author ? comment.author.name : SELF_NAME}
        view={comment.author?.avatar ?? null}
        size={props.avatarSize ?? 32}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <header className="flex items-center gap-2">
          <span
            className={`truncate text-[13px] font-bold ${withdrawn ? 'text-ink-muted' : 'text-ink-strong'}`}
          >
            {name}
          </span>
          <span className="shrink-0 text-xs text-ink-muted">
            <time dateTime={comment.createdAt}>
              {formatCommentTime(comment.createdAt, ctx.now)}
            </time>
            {mode === 'editing' ? ' 編集中' : edited && ' ・編集済み'}
          </span>
          <span className="ml-auto">
            {mode === 'view' && (
              <CommentMenu
                commentId={comment.id}
                authorName={name}
                author={comment.author}
                own={own}
                hiddenOwn={hiddenOwn}
                onEdit={() => setMode('editing')}
                onDelete={() => setMode('confirmDelete')}
              />
            )}
          </span>
        </header>

        {mode === 'editing' ? (
          <CommentComposer
            label="コメントの編集"
            submitLabel="保存する"
            initialBody={body}
            autoFocus
            onCancel={() => setMode('view')}
            onSubmit={async next => {
              const result = await editEventComment(comment.id, next);
              if (result.ok) {
                ctx.setEditedBody(comment.id, result.body);
                setMode('view');
                return { ok: true };
              }
              if ('needs' in result) redirectForMember(result.needs);
              return { ok: false, error: result.error };
            }}
          />
        ) : (
          <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink-body">
            {body}
          </p>
        )}

        {mode !== 'editing' && (
          <div className="flex items-center gap-4 text-[13px]">
            <LikeControl commentId={comment.id} count={comment.likeCount} own={own} />
            {props.onReply && (
              <button
                type="button"
                onClick={() => ctx.ensureMember() && props.onReply?.()}
                disabled={ctx.viewer === null}
                className="font-bold text-ink-body hover:underline disabled:opacity-60"
              >
                返信
              </button>
            )}
          </div>
        )}

        {mode === 'confirmDelete' && (
          <div
            role="group"
            aria-label="コメントの削除"
            className="flex flex-wrap items-center gap-2 rounded-lg bg-status-cancelled-surface px-3 py-2 text-[13px]"
          >
            <span className="mr-auto text-ink-body">このコメントを削除しますか？</span>
            <button
              type="button"
              onClick={onDelete}
              disabled={deleting}
              className="rounded-md bg-status-cancelled px-3 py-1 font-bold text-white disabled:opacity-60"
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
              className="rounded-md border border-(--line-soft) bg-white px-3 py-1 text-ink-body"
            >
              やめる
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs text-status-cancelled">
            {error}
          </p>
        )}
      </div>
    </article>
  );
}

function LikeControl(props: { commentId: number; count: number; own: boolean }) {
  const ctx = useComments();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const entry = ctx.likeOf(props.commentId, props.count);

  if (props.own) {
    return (
      <span className="inline-flex items-center gap-1 text-ink-muted">
        <HeartIcon aria-hidden="true" className="size-3.5" />
        <span className="sr-only">いいね</span>
        <span className="font-numeric tabular-nums">{entry.count}</span>
      </span>
    );
  }

  async function onClick() {
    setError(null);
    setPending(true);
    try {
      setError(await ctx.toggleLike(props.commentId, entry));
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={onClick}
        disabled={ctx.viewer === null || pending}
        aria-pressed={entry.liked}
        aria-label={`いいね ${entry.count}件`}
        className={`inline-flex items-center gap-1 disabled:opacity-60 ${
          entry.liked ? 'font-bold text-primary-700' : 'text-ink-muted hover:text-ink-body'
        }`}
      >
        <HeartIcon
          aria-hidden="true"
          className="size-3.5"
          fill={entry.liked ? 'currentColor' : 'none'}
        />
        <span className="font-numeric tabular-nums">{entry.count}</span>
      </button>
      {error && (
        <span role="alert" className="text-xs text-status-cancelled">
          {error}
        </span>
      )}
    </span>
  );
}

function CommentMenu(props: {
  commentId: number;
  authorName: string;
  author: EventCommentAuthor | null;
  own: boolean;
  hiddenOwn: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const ctx = useComments();
  const [reporting, setReporting] = useState(false);
  const viewer = ctx.viewer;
  // 読み終える前と、読めなかった時 (自分のコメントか分からない) は出さない
  if (!viewer || (!props.own && viewer.viewer === 'unknown')) return null;

  const items: ReactNode[] = props.own
    ? [
        !props.hiddenOwn && (
          <DropdownMenuItem key="edit" onClick={props.onEdit}>
            編集
          </DropdownMenuItem>
        ),
        <DropdownMenuItem key="delete" variant="destructive" onClick={props.onDelete}>
          削除
        </DropdownMenuItem>,
      ]
    : [
        <DropdownMenuItem key="report" variant="destructive" onClick={() => setReporting(true)}>
          通報する
        </DropdownMenuItem>,
      ];

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={
            props.own ? '自分のコメントのメニュー' : `${props.authorName}さんのコメントのメニュー`
          }
          className="grid size-8 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-muted"
        >
          <MoreHorizontalIcon aria-hidden="true" className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-max min-w-32">
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
      {!props.own && (
        <ReportReasonDialog
          title="このコメントを通報する"
          reasons={REPORT_REASONS}
          done={REPORT_DONE}
          send={reason => reportEventComment(props.commentId, reason)}
          open={reporting}
          onOpenChange={setReporting}
          subject={
            <div className="mt-3 flex items-center gap-2.5">
              <Avatar
                name={props.author?.name ?? null}
                view={props.author?.avatar ?? null}
                size={40}
              />
              <span className="text-[13px] text-ink-body">{props.authorName} さんのコメント</span>
            </div>
          }
        />
      )}
    </>
  );
}

/** 消した・非表示のコメントの置き換え (返信が残っている時だけ出す) */
export function CommentPlaceholder({ state }: { state: 'deleted' | 'hidden' }) {
  return (
    <p className="rounded-lg bg-muted px-3 py-2.5 text-[13px] text-ink-muted">
      {state === 'deleted' ? 'このコメントは削除されました' : 'このコメントは非表示になりました'}
    </p>
  );
}

/** 非表示の自分のコメントを包む (本人にだけ見えている印) */
export function HiddenOwnFrame({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex flex-col gap-2 rounded-xl bg-warning-surface px-3 py-3"
      data-testid="event-comment-hidden-own"
    >
      <p className="text-xs font-bold text-warning-ink">
        このコメントは非表示になっています。あなたにだけ見えています
      </p>
      {children}
    </div>
  );
}
