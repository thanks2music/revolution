import type { CardRating as CardRatingValue } from '@/lib/reviews/card-rating';

import { ReviewStars } from './ReviewStars';

/**
 * カードの評価の欄 (要件 §12、Figma 5 企画の「会場を選ぶ」のカード、one-more-time #173)。
 * 「★★★★☆ 4.2 (128) ・ 写真480枚」/ 0 件は「口コミ 0件」(星は出さない) / 開催前・日程未発表・中止は何も出さない
 */
export function CardRating({
  rating,
  className = '',
}: {
  rating: CardRatingValue;
  className?: string;
}) {
  if (rating.kind === 'none') return null;
  if (rating.kind === 'empty') {
    return (
      <p
        data-testid="card-rating"
        data-kind="empty"
        className={`text-xs text-ink-muted ${className}`}
      >
        口コミ 0件
      </p>
    );
  }
  return (
    <p
      data-testid="card-rating"
      data-kind="rated"
      className={`flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted ${className}`}
    >
      <ReviewStars rating={rating.average} className="text-sm" />
      <span className="font-numeric font-bold tabular-nums text-ink-strong">
        {rating.average.toFixed(1)}
      </span>
      <span className="font-numeric tabular-nums">({rating.count})</span>
      {rating.photoCount !== null && rating.photoCount > 0 && (
        <span className="font-numeric tabular-nums">・ 写真{rating.photoCount}枚</span>
      )}
    </p>
  );
}
