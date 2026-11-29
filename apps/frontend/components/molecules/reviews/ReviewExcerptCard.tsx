import Link from 'next/link';

import type { ReviewExcerpt } from '@/lib/reviews/excerpts';
import { WITHDRAWN_AUTHOR_NAME } from '@/lib/reviews/author';
import { reviewFacts } from '@/lib/reviews/facts';
import { formatVisitedMonth } from '@revolution/reviews/labels';

import { ReviewStars } from './ReviewStars';

/**
 * 開催のページの外に出す口コミ 1 件 (Figma #1 の新着・#4・#5 の抜粋・⑨ 口コミの一覧、one-more-time #173)。
 * どの開催の口コミかを先頭に出し、開催のページへリンクする。ネタバレの口コミは、星・訪問月・入り方までは出し、
 * 本文は出さない (開くこともしない。読みたい人は開催のページで開く)
 */
export function ReviewExcerptCard({
  review,
  clampBody = false,
}: {
  review: ReviewExcerpt;
  /** 横に流れる帯 (#1) では本文を 3 行で切る */
  clampBody?: boolean;
}) {
  const facts = reviewFacts(review);
  const meta = [
    review.authorName ?? WITHDRAWN_AUTHOR_NAME,
    review.visitedMonth && `${formatVisitedMonth(review.visitedMonth)} 訪問`,
  ].filter(Boolean);

  return (
    <article
      data-testid="review-excerpt"
      className="flex h-full flex-col gap-1.5 rounded-2xl border border-(--line-soft) bg-bg-elevated p-3.5"
    >
      <Link
        href={review.occurrenceUrl}
        className="font-display text-[13px] font-bold text-primary-700 hover:underline"
      >
        {review.occurrenceName}
      </Link>
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted">
        <ReviewStars rating={review.rating} />
        <span>{meta.join(' ・ ')}</span>
      </p>
      {facts.length > 0 && <p className="text-xs text-ink-body">{facts.join(' ・ ')}</p>}
      {review.hasSpoiler ? (
        <p
          data-testid="review-excerpt-spoiler"
          className="rounded-[10px] bg-bg-tinted px-3 py-2.5 text-xs text-ink-body"
        >
          ネタバレを含む口コミです。本文と写真は、開催のページで開いて読めます
        </p>
      ) : (
        review.body && (
          <p
            className={`whitespace-pre-wrap text-[13px] leading-relaxed text-ink-body ${clampBody ? 'line-clamp-3' : ''}`}
          >
            {review.body}
          </p>
        )
      )}
    </article>
  );
}
