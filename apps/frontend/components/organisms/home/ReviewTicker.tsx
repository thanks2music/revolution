'use client';

import Link from 'next/link';
import { useState, type CSSProperties } from 'react';

import { ReviewStars } from '@/components/molecules/reviews/ReviewStars';
import type { ReviewTickerItem } from '@/lib/home/review-ticker';

/** これより少ないと、流しても同じ口コミがすぐ繰り返されて見えるので、流さずに並べる */
const MIN_TO_SCROLL = 3;

/**
 * 流す時に、1 周分 (コピー 1 つ) を除いた残りに並べる口コミの数の下限。
 * ピル 1 つは 150px 以上あるので、8 つあれば PC の帯の幅 (最大約 1,000px) を埋め、流れの途中で右端が空かない
 */
const MIN_PILLS_TO_FILL = 8;

/** 口コミ 1 件が帯を流れ切るまでの秒数 (速さ)。件数が変わっても同じ速さで流す */
const SECONDS_PER_ITEM = 6;

/**
 * ホームの Hero の下で、口コミの断片 (★と一言) を横に流す帯 (Figma のホーム「口コミの帯 (流れる)」)。
 *
 * - 流すのは `motion-safe` の時だけ。動きを減らす設定の人には流さず、横にスクロールできる 1 列にする
 * - 流す時は `overflow: clip` にする (スクロールの箱にしない。リンクへフォーカスした時にブラウザが
 *   帯をスクロールさせ、流れがずれたまま戻らなくなるため)
 * - 自動で 5 秒を超えて動くので、止める手段を持つ (WCAG 2.2.2): 一時停止のボタン、マウスを載せる、
 *   中のリンクにフォーカスする、のどれでも止まる
 * - 同じ中身のコピーを並べ、コピー 1 つ分だけ左へ流して繋ぎ目を消す。コピーの数は、口コミが少なくても
 *   帯の幅を埋められる数にする。読み上げとタブ移動の対象は最初のコピーだけ (残りは `aria-hidden` + `inert`)
 */
export function ReviewTicker({ items }: { items: ReviewTickerItem[] }) {
  const [paused, setPaused] = useState(false);

  const list = (copy: number) => (
    <ul
      key={copy}
      className={`flex shrink-0 gap-2 pr-2 ${copy > 0 ? 'motion-reduce:hidden' : ''}`}
      {...(copy > 0 ? { 'aria-hidden': true, inert: true } : {})}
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

  if (items.length < MIN_TO_SCROLL) {
    // 1 件の本文が長いと帯の幅を超える。中央寄せのままだと左にはみ出た分にスクロールで届かないので safe にする
    return <div className="flex justify-center-safe overflow-x-auto">{list(0)}</div>;
  }

  const copies = 1 + Math.ceil(MIN_PILLS_TO_FILL / items.length);
  // 流す距離 (コピー 1 つ) は件数に比例するので、時間も件数に比例させて速さを揃える
  const track = {
    '--review-ticker-shift': `${-100 / copies}%`,
    animationDuration: `${items.length * SECONDS_PER_ITEM}s`,
  } as CSSProperties;

  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1 overflow-x-auto motion-safe:overflow-clip">
        <div
          className="flex w-max motion-safe:animate-review-ticker hover:[animation-play-state:paused] focus-within:[animation-play-state:paused]"
          style={paused ? { ...track, animationPlayState: 'paused' } : track}
        >
          {Array.from({ length: copies }, (_, i) => list(i))}
        </div>
      </div>
      {/* トグルなので、名前は状態で変えず、止めているかは aria-pressed で伝える (WAI-ARIA APG の Button) */}
      <button
        type="button"
        onClick={() => setPaused(p => !p)}
        aria-pressed={paused}
        aria-label="口コミの帯を止める"
        className="flex size-8 shrink-0 items-center justify-center rounded-full border border-(--line-soft) bg-bg-elevated text-ink-muted transition-colors hover:text-ink-strong motion-reduce:hidden"
      >
        <span aria-hidden="true" className="text-[10px] leading-none">
          {paused ? '▶' : '❚❚'}
        </span>
      </button>
    </div>
  );
}
