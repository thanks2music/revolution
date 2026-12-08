/**
 * PC の右の列の「コメント」(Figma `334:3731`)。件数と、本文のコメントの欄へのジャンプ。
 * 件数はページを描いた時の物 (ISR)。書いた・消した後の件数は欄の見出しが持つ。読めなかった時は出さない
 */

import { EVENT_COMMENTS_ANCHOR } from '@/lib/event/comment-view';

export function EventCommentsJump({ count }: { count: number | null }) {
  // 見出しの landmark は本文の欄だけにする (同じ名前の region が 2 つにならないように)。ここは div
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-(--line-soft) bg-bg-elevated p-5">
      <h2 className="flex items-baseline gap-2 font-display text-base font-bold text-ink-strong">
        コメント
        {count !== null && (
          <span className="font-numeric text-xs font-normal text-ink-muted tabular-nums">
            {count}件
          </span>
        )}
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
    </div>
  );
}
