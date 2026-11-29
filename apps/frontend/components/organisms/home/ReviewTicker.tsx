'use client';

import Link from 'next/link';
import { useState } from 'react';

import { ReviewStars } from '@/components/molecules/reviews/ReviewStars';
import type { ReviewTickerItem } from '@/lib/home/review-ticker';

/** これより少ないと、流しても同じ口コミがすぐ繰り返されて見えるので、流さずに並べる */
const MIN_TO_SCROLL = 3;

/**
 * 1 周分に並べる口コミの数の下限。足りない時は同じ口コミを繰り返して埋める。
 * ピル 1 つは 150px 以上あるので、8 つあれば PC の帯の幅 (最大約 1,000px) を埋め、流れの途中で右端が空かない
 */
const MIN_PILLS_PER_CYCLE = 8;

/** ピル 1 つ分が流れる秒数。1 周の時間をピルの数に比例させ、件数が変わっても同じ速さで流す */
const SECONDS_PER_PILL = 6;

/**
 * ホームの Hero の下で、口コミの断片 (★と一言) を横に流す帯 (Figma のホーム「口コミの帯 (流れる)」)。
 *
 * - 流すのは `motion-safe` の時だけ。動きを減らす設定の人には流さず、横にスクロールできる 1 列にする
 * - 流す時は `overflow: clip` にする (スクロールの箱にしない。リンクへフォーカスした時にブラウザが
 *   帯をスクロールさせ、流れがずれたまま戻らなくなるため)
 * - 自動で 5 秒を超えて動くので、止める手段を持つ (WCAG 2.2.2): 一時停止のボタン、マウスを載せる、
 *   中のリンクにフォーカスする、のどれでも止まる
 * - 1 周分 (口コミが少なければ繰り返して埋めた物) を 2 つ並べ、半分 (= 1 周分) 左へ流して繋ぎ目を消す。
 *   読み上げとタブ移動の対象は最初の 1 回分だけ (繰り返した分は `aria-hidden` + `inert`)
 */
export function ReviewTicker({ items }: { items: ReviewTickerItem[] }) {
  const [paused, setPaused] = useState(false);

  const pill = (item: ReviewTickerItem, key: string, hidden: boolean) => (
    <li
      key={key}
      {...(hidden ? { 'aria-hidden': true, inert: true, className: 'motion-reduce:hidden' } : {})}
    >
      <Link
        href={item.href}
        className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-(--line-soft) bg-bg-elevated px-3 py-2 text-xs text-ink-body transition-colors hover:border-primary-300 md:px-4 md:text-[13px]"
      >
        <ReviewStars rating={item.rating} className="text-[11px] md:text-xs" />
        <span className="max-w-56 truncate md:max-w-72">{item.text}</span>
      </Link>
    </li>
  );

  if (items.length < MIN_TO_SCROLL) {
    // 1 件の本文が長いと帯の幅を超える。中央寄せのままだと左にはみ出た分にスクロールで届かないので safe にする
    return (
      <div className="flex justify-center-safe overflow-x-auto">
        <ul className="flex shrink-0 gap-2">
          {items.map(item => pill(item, String(item.id), false))}
        </ul>
      </div>
    );
  }

  const repeat = Math.ceil(MIN_PILLS_PER_CYCLE / items.length);
  // 2 周分。最初の 1 回分 (copy 0) だけを読み上げとタブ移動の対象にする。
  // 末尾に間 (pr-2) を足し、半分の幅を「1 周分 + 間」に揃える (足さないと繋ぎ目で間の半分だけ跳ねる)
  const pills = Array.from({ length: repeat * 2 }, (_, copy) =>
    items.map(item => pill(item, `${copy}-${item.id}`, copy > 0))
  );

  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1 overflow-x-auto motion-safe:overflow-clip">
        <ul
          className="flex w-max gap-2 pr-2 motion-safe:animate-review-ticker hover:[animation-play-state:paused] focus-within:[animation-play-state:paused]"
          style={{
            animationDuration: `${repeat * items.length * SECONDS_PER_PILL}s`,
            animationPlayState: paused ? 'paused' : undefined,
          }}
        >
          {pills}
        </ul>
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
