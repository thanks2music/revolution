'use client';

/**
 * コメントを書く・返信する・直す欄 (Figma `332:1515` の「入力中」「300字を超えた」「返信を書く」「編集中」)。
 *
 * - 字数は書いている間ずっと出す。数えるのは送る形 (前後の空白を落とした物) で、サーバーと同じ数え方
 * - 300 字を超えたら赤で数え、送るボタンを押せなくする
 * - 続けて投稿できない (30 秒たっていない) 時は、残りの秒を数えて、0 になるまで送らせない
 */

import { useEffect, useId, useState } from 'react';

import {
  EVENT_COMMENT_MAX_CHARS,
  countEventCommentChars,
  normalizeEventCommentBody,
} from '@revolution/schemas/event-comment';

export type ComposerResult =
  { ok: true } | { ok: false; error: string; retryAfterSeconds?: number };

export function CommentComposer(props: {
  /** 読み上げの名前 (「コメント」「みかんさんへの返信」「コメントの編集」) */
  label: string;
  placeholder?: string;
  submitLabel: string;
  initialBody?: string;
  /** 送る。ok なら、書いた欄を空にする (直す欄は呼ぶ側が閉じる) */
  onSubmit: (body: string) => Promise<ComposerResult>;
  /** 「やめる」(返信と直す時だけ) */
  onCancel?: () => void;
  autoFocus?: boolean;
  rows?: number;
}) {
  const [body, setBody] = useState(props.initialBody ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const counterId = useId();
  const errorId = useId();

  // 続けて投稿できない時の残りの秒を 1 秒ずつ減らす。0 になったら案内を消して送れるようにする
  useEffect(() => {
    if (waitSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      if (waitSeconds === 1) setError(null);
      setWaitSeconds(waitSeconds - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [waitSeconds]);

  const chars = countEventCommentChars(normalizeEventCommentBody(body));
  const over = chars > EVENT_COMMENT_MAX_CHARS;
  const unchanged =
    props.initialBody !== undefined &&
    normalizeEventCommentBody(body) === normalizeEventCommentBody(props.initialBody);
  const canSubmit = chars > 0 && !over && !pending && waitSeconds <= 0 && !unchanged;

  async function submit() {
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    try {
      const result = await props.onSubmit(body);
      if (result.ok) {
        if (props.initialBody === undefined) setBody('');
        return;
      }
      setError(result.error);
      if (result.retryAfterSeconds) setWaitSeconds(result.retryAfterSeconds);
    } catch {
      setError('送れませんでした。通信を確かめて、もう一度お試しください');
    } finally {
      setPending(false);
    }
  }

  const message = over ? `${EVENT_COMMENT_MAX_CHARS}字以内にしてください` : error;

  return (
    <div
      className={`flex flex-col gap-2 rounded-xl border bg-white px-3.5 py-3 ${
        over || error
          ? 'border-status-cancelled'
          : 'border-(--line-soft) focus-within:border-primary-500'
      }`}
    >
      <textarea
        value={body}
        onChange={event => {
          setBody(event.target.value);
          // 書き直したら前の失敗の案内を消す (待っている間の案内は残す)
          if (waitSeconds <= 0) setError(null);
        }}
        onKeyDown={event => {
          // Ctrl / ⌘ + Enter で送る (Enter だけでは改行)
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          }
        }}
        aria-label={props.label}
        aria-describedby={`${counterId}${message ? ` ${errorId}` : ''}`}
        aria-invalid={over || undefined}
        placeholder={props.placeholder}
        rows={props.rows ?? 3}
        // 300 字を超えた分も入れられる (消して直せるように)。送る前に止める
        maxLength={EVENT_COMMENT_MAX_CHARS * 4}
        autoFocus={props.autoFocus}
        className="w-full resize-y bg-transparent text-[15px] leading-relaxed text-ink-body outline-none placeholder:text-ink-muted"
      />
      {message && (
        <p id={errorId} className="text-xs font-bold text-status-cancelled">
          {/* 読み上げは案内の 1 回だけ。残りの秒は毎秒変わるので、alert の外に出し、読み上げない */}
          <span role="alert">
            {message}
            {waitSeconds > 0 && (
              <span className="sr-only">。少し待ってから、もう一度お試しください</span>
            )}
          </span>
          {waitSeconds > 0 && <span aria-hidden>。あと{waitSeconds}秒お待ちください</span>}
        </p>
      )}
      <div className="flex items-center gap-2">
        <span
          id={counterId}
          className={`font-numeric mr-auto text-xs tabular-nums ${
            over ? 'font-bold text-status-cancelled' : 'text-ink-muted'
          }`}
        >
          {chars} / {EVENT_COMMENT_MAX_CHARS}
        </span>
        {props.onCancel && (
          <button
            type="button"
            onClick={props.onCancel}
            disabled={pending}
            className="rounded-full border border-(--line-soft) bg-white px-4 py-1.5 text-sm font-bold text-ink-body hover:bg-muted disabled:opacity-50"
          >
            やめる
          </button>
        )}
        <button
          type="button"
          onClick={submit}
          disabled={!canSubmit}
          className="rounded-full bg-primary-strong px-4 py-1.5 text-sm font-bold text-white hover:bg-primary-strong-hover disabled:bg-muted disabled:text-ink-muted"
        >
          {pending ? '送っています…' : props.submitLabel}
        </button>
      </div>
    </div>
  );
}
