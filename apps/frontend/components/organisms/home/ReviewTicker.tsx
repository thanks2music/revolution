'use client';

import Link from 'next/link';
import { useState } from 'react';

import { ReviewStars } from '@/components/molecules/reviews/ReviewStars';
import type { ReviewTickerItem } from '@/lib/home/review-ticker';

/** これより少ないと、流しても同じ口コミがすぐ繰り返されて見えるので、流さずに並べる */
export const REVIEW_TICKER_MIN_TO_SCROLL = 3;

/**
 * ホームの Hero の下で、口コミの断片 (★と一言) を横に流す帯 (Figma のホーム「口コミの帯 (流れる)」)。
 *
 * - 流すのは `motion-safe` の時だけ。動きを減らす設定の人には流さず、横にスクロールできる 1 列にする
 * - 自動で 5 秒を超えて動くので、止める手段を持つ (WCAG 2.2.2): 一時停止のボタン、マウスを載せる、
 *   中のリンクにフォーカスする、のどれでも止まる
 * - 繋ぎ目を無くすため中身を 2 回並べる。2 回目は読み上げとタブ移動から外す (`aria-hidden` + `inert`)
 */
export function ReviewTicker({ items }: { items: ReviewTickerItem[] }) {
  const [paused, setPaused] = useState(false);
  const scrolls = items.length >= REVIEW_TICKER_MIN_TO_SCROLL;

  const list = (copy: boolean) => (
    <ul
      className="flex shrink-0 gap-2 pr-2"
      {...(copy ? { 'aria-hidden': true, inert: true } : {})}
    >
      {items.map(item => (
        <li key={item.id}>
          <Link
            href={item.href}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-(--line-soft) bg-bg-elevated px-3 py-2 text-xs text-ink-body transition-colors hover:border-primary-300 md:px-4 md:text-[13px]"
          >
            <ReviewStars rating={item.rating} className="text-[11px] md:text-xs" />
            <span className="max-w-56 truncate md:max-w-72">{item.text}</span>
          </Link>
        </li>
      ))}
    </ul>
  );

  if (!scrolls) {
    return <div className="flex justify-center overflow-x-auto">{list(false)}</div>;
  }

  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1 overflow-x-auto motion-safe:overflow-hidden">
        <div
          data-testid="review-ticker-track"
          className="group flex w-max motion-safe:animate-review-ticker hover:[animation-play-state:paused] focus-within:[animation-play-state:paused]"
          style={paused ? { animationPlayState: 'paused' } : undefined}
        >
          {list(false)}
          <div className="motion-reduce:hidden">{list(true)}</div>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setPaused(p => !p)}
        aria-pressed={paused}
        aria-label={paused ? '口コミの帯を流す' : '口コミの帯を止める'}
        className="flex size-8 shrink-0 items-center justify-center rounded-full border border-(--line-soft) bg-bg-elevated text-ink-muted transition-colors hover:text-ink-strong motion-reduce:hidden"
      >
        <span aria-hidden="true" className="text-[10px] leading-none">
          {paused ? '▶' : '❚❚'}
        </span>
      </button>
    </div>
  );
}
