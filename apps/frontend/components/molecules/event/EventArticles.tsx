import Link from 'next/link';

import { SectionHeader } from '@/components/molecules/SectionHeader';
import { formatJstDate } from '@/lib/date';
import type { ArticleIndexItem } from '@/lib/mdx/article-types';
import { getArticleUrl } from '@/lib/mdx/article-url';

/**
 * 企画ページの記事への導線 (Figma 5 の 2026-12 改訂 `328:1665` / PC `334:3211`)。
 *
 * - `EventLatestArticle`: h1 とアイキャッチの下に置く、最新の記事 1 本の大きなカード
 * - `EventArticles`: 2 本目からの記事。コメントの後の「この企画の記事」
 *
 * 記事の選び方は `lib/event/articles.ts` (`selectEventArticles`)。
 */

function ArticleMeta({ article, className }: { article: ArticleIndexItem; className: string }) {
  return (
    <span className={`flex items-center gap-2 text-xs ${className}`}>
      <time className="font-numeric tabular-nums tracking-wide" dateTime={article.date}>
        {formatJstDate(article.date, 'numeric')}
      </time>
      <span aria-hidden="true">・</span>
      <span>{article.author}</span>
    </span>
  );
}

export function EventLatestArticle({ article }: { article: ArticleIndexItem }) {
  return (
    <Link
      href={getArticleUrl(article)}
      data-testid="event-latest-article"
      className="group mb-6 flex flex-col gap-2 rounded-xl border border-(--line-soft) bg-bg-elevated p-4 transition-colors hover:border-(--line-strong) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500"
    >
      <span className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-bold text-primary-700">
          最新の記事
        </span>
        <ArticleMeta article={article} className="text-ink-muted" />
      </span>
      <span className="font-body text-lg font-bold leading-snug text-ink-strong group-hover:text-primary-700">
        {article.title}
      </span>
      {article.excerpt && <span className="line-clamp-2 text-sm text-ink-body">{article.excerpt}</span>}
      <span aria-hidden="true" className="self-end font-display text-sm font-bold text-primary-700">
        記事を読む →
      </span>
    </Link>
  );
}

export function EventArticles({ articles, className = '' }: { articles: readonly ArticleIndexItem[]; className?: string }) {
  return (
    <section
      className={`flex flex-col gap-1 rounded-2xl border border-article-line bg-article p-5 md:p-6 ${className}`}
    >
      {/* 見出しと「読み物」の印は、ホームの新着記事 (同じクリーム地の帯) と同じ */}
      <SectionHeader
        variant="compact"
        title="この企画の記事"
        badge={
          <span className="rounded-md border border-article-line px-1.5 py-0.5 text-[11px] text-article-muted">
            読み物
          </span>
        }
      />
      <ul className="grid gap-3 md:grid-cols-2">
        {articles.map((article) => (
          <li key={article.slug}>
            <Link
              href={getArticleUrl(article)}
              className="group flex h-full flex-col gap-2 rounded-xl border border-article-line bg-bg-elevated p-4 transition-colors hover:border-article-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              <ArticleMeta article={article} className="text-article-muted" />
              <span className="font-body font-bold leading-snug text-article-ink group-hover:text-primary-700">
                {article.title}
              </span>
              {article.excerpt && (
                <span className="hidden text-sm text-article-muted md:line-clamp-3">{article.excerpt}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
