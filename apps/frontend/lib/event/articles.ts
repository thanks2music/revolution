import { isArticleEyecatch } from '@/lib/mdx/article-image';
import type { ArticleIndexItem } from '@/lib/mdx/article-types';

/**
 * 企画ページに出す記事を選ぶ (Layer 1、純粋関数)。新しい順 (date 降順) で返す。
 *
 * 紐付けは `event_data.event_slug` (= 取り込みの自然キー `events.slug`) の一致だけ。
 * 作品ハブ (`selectTitleArticles`) にある `title_slugs` のフォールバックは持たない:
 * 作品の slug では、その作品のどの企画の記事かが分からないため。
 *
 * 先頭がアイキャッチと「最新の記事」のカード、2 本目からが「この企画の記事」になる。
 */
export function selectEventArticles(
  articles: readonly ArticleIndexItem[],
  eventSlug: string,
): ArticleIndexItem[] {
  return articles
    .filter((article) => article.event_data?.event_slug === eventSlug)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * 企画ページのアイキャッチ (と OGP の画像): 最新の記事の `ogImage` が R2 の画像の時だけ。無ければ null
 * (既定の OGP 画像などは出さない。`isArticleEyecatch`)
 */
export function eventEyecatch(articles: readonly ArticleIndexItem[]): string | null {
  const ogImage = articles[0]?.ogImage;
  return isArticleEyecatch(ogImage) ? ogImage : null;
}
