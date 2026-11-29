import type { ReviewExcerpt } from '@/lib/reviews/excerpts';

export type ReviewTickerItem = {
  id: number;
  rating: number;
  /** 帯に出す 1 行 (本文。ネタバレや本文の無い口コミは開催の名前) */
  text: string;
  href: string;
};

/**
 * 新着の口コミを、ホームの口コミの帯の 1 行にする (Layer 1)。
 * 帯に出すのは本文の 1 行目。ネタバレの口コミと本文の無い口コミは、本文の代わりに開催の名前を出す
 * (ネタバレの本文は開催のページで開いた人だけが読む。`ReviewExcerptCard` と同じ扱い)
 */
export function toReviewTickerItems(reviews: ReviewExcerpt[]): ReviewTickerItem[] {
  return reviews.map(review => {
    const firstLine = review.hasSpoiler
      ? undefined
      : review.body
          ?.split('\n')
          .find(line => line.trim())
          ?.trim();
    return {
      id: review.id,
      rating: review.rating,
      text: firstLine || review.occurrenceName,
      href: review.occurrenceUrl,
    };
  });
}
