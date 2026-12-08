/**
 * PC の右の列の「コメント」(Figma `334:3731`)。件数と、本文のコメントの欄へのジャンプ。
 * 件数はページを描いた時の物 (ISR)。書いた・消した後の件数は欄の見出しが持つ
 */

import { EVENT_COMMENTS_ANCHOR } from '@/lib/event/comment-view';

export function EventCommentsJump({ count }: { count: number }) {
  return (
    <section
      aria-labelledby="event-comments-jump-heading"
      className="flex flex-col gap-2 rounded-2xl border border-(--line-soft) bg-bg-elevated p-5"
    >
      <h2
        id="event-comments-jump-heading"
        className="flex items-baseline gap-2 font-display text-base font-bold text-ink-strong"
      >
        コメント
        <span className="font-numeric text-xs font-normal text-ink-muted tabular-nums">
          {count}件
        </span>
      </h2>
      <p className="text-[13px] text-ink-muted">
        行ったかどうかは問いません。この企画について気軽にどうぞ
      </p>
      <a
        href={`#${EVENT_COMMENTS_ANCHOR}`}
        className="text-[13px] font-bold text-primary-700 hover:underline"
      >
        コメントを読む・書く ↓
      </a>
    </section>
  );
}
