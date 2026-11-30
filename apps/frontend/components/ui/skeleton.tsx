import { cn } from 'cn';

/**
 * 読み込み中に、中身と同じ大きさで置くグレーの枠 (shadcn/ui の Skeleton。Figma の部品 Skeleton)。
 *
 * - 色はトークン `--skeleton` (Figma の color/neutral-surface)。shadcn の既定 `bg-accent` は
 *   このサイトでは `--bg-tinted` (水色) になり、ヘッダーの地と見分けにくいので替えている
 * - 動きはゆっくり明滅 (`animate-pulse`)。OS の「視差効果を減らす」など、動きを減らす設定の人には止める
 * - 中身の代わりの飾りなので読み上げない (`aria-hidden`)。読み込み中であることを伝える時は、
 *   使う側で `role="status"` などを別に置く
 * - 大きさと角丸は使う側で `className` に渡す
 */
function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('animate-pulse rounded-md bg-skeleton motion-reduce:animate-none', className)}
      {...props}
    />
  );
}

export { Skeleton };
