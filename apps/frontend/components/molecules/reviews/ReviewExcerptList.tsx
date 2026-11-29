import Link from 'next/link';
import type { ReactNode } from 'react';

import { REVIEW_LIST_PAGE_SIZE, type ReviewExcerpt } from '@/lib/reviews/excerpts';
import { withPage } from '@/lib/reviews/paths';

import { ReviewExcerptCard } from './ReviewExcerptCard';

/**
 * 口コミの一覧 (Figma ⑨ R1 `/reviews`・R2 `/titles/{slug}/reviews`、one-more-time #173)。
 * 見出し・件数・新しい順のカード・前後のページへのリンク。0 件の時は `empty` を出す
 */
export function ReviewExcerptList({
  heading,
  countLabel,
  subtitle,
  reviews,
  page,
  totalPages,
  basePath,
  empty,
}: {
  heading: string;
  countLabel: string;
  subtitle: string;
  reviews: ReviewExcerpt[];
  page: number;
  totalPages: number;
  basePath: string;
  empty: ReactNode;
}) {
  return (
    <section aria-labelledby="review-list-heading" data-testid="review-list">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h1
          id="review-list-heading"
          className="font-display text-2xl font-bold text-ink-strong md:text-3xl"
        >
          {heading}
        </h1>
        <p className="font-numeric text-sm font-bold tabular-nums text-primary-700">{countLabel}</p>
      </div>
      <p className="mb-5 text-xs text-ink-body">{subtitle}</p>

      {reviews.length > 0 ? (
        <ul className="flex flex-col gap-2.5">
          {reviews.map(review => (
            <li key={review.id}>
              <ReviewExcerptCard review={review} />
            </li>
          ))}
        </ul>
      ) : (
        empty
      )}

      {(page > 1 || page < totalPages) && (
        <nav aria-label="ページ" className="mt-5 flex justify-between gap-4 text-sm font-bold">
          {page > 1 ? (
            <Link href={withPage(basePath, page - 1)} className="text-primary-700 hover:underline">
              ← 前の {REVIEW_LIST_PAGE_SIZE} 件
            </Link>
          ) : (
            <span />
          )}
          {page < totalPages && (
            <Link href={withPage(basePath, page + 1)} className="text-primary-700 hover:underline">
              次の {REVIEW_LIST_PAGE_SIZE} 件を見る →
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
