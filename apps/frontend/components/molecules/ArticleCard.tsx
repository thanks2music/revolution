import Image from 'next/image';
import Link from 'next/link';
// fs を持つ articles.ts ではなく client-safe な分割モジュールから import
// (PaginatedArticleGrid 経由で Client Component bundle に取り込まれるため)
import { getArticleUrl } from '@/lib/mdx/article-url';
import type { ArticleIndexItem } from '@/lib/mdx/article-types';
import { formatJstDate } from '@/lib/date';
import { isArticleEyecatch } from '@/lib/mdx/article-image';

/**
 * 記事カード。
 *
 * ## 意匠 (Claude Design v6 #17/#18、2026-08-22 全面変更)
 *
 * **クリーム地**。記事だけがサイト内でこの地色を持ち、「開催情報 (青) と読み物
 * (クリーム) は別種のコンテンツ」という区別を視覚言語で表す。
 *
 * 見出しは、ほかの見出し (h1〜h6 は Zen Kaku Gothic New の 900) と違い、本文と同じ
 * Noto Sans JP の太字にしている (`font-body font-bold`)。v6 では明朝だったが、
 * 2026-10-26 にサイトのフォントを 2 つに統一した時に替えた (BOSS 決定)。
 *
 * ⚠️ **v6 の規約に従い、カード内のカテゴリチップと抜粋を撤去した** (2026-08-22
 *    BOSS 承認)。旧実装は白地 + サンセリフ + チップ + 抜粋で、情報量は多かったが
 *    記事と開催の区別が付いていなかった。カテゴリでの絞り込みは
 *    `/titles/{slug}/articles` のチップ行と `/articles?category=` が担う。
 *
 * ⚠️ v6 の記事メタ行の指定色 `#9C8756` は 3.38:1 で WCAG AA を割るため、
 *    `--ink-article-muted` (#806c3e、4.92:1) へ是正した。経緯は
 *    `styles/globals.css` のトークン定義を参照。
 *
 * ## サムネイル (2026-11-29 BOSS 確定)
 *
 * アイキャッチがある記事 (`isArticleEyecatch`) だけ、左に正方形のサムネイルを出す。
 * 無い記事は今の文字だけのカードのまま (Figma の「article」の灰色の箱は描かない)。
 *
 * ## `feature` variant は v6 の対象外
 *
 * トップ先頭の大型カードは **v5 #1 ホームの領域**で、v6 は触れていない。
 * 構成ごと見直す「トップ改修」タスクで判断するため、ここでは寸法だけを
 * 引き継ぎ、意匠は default と揃えている。
 */

type Variant = 'default' | 'feature';

type Props = {
  article: ArticleIndexItem;
  variant?: Variant;
  /** 見出しの下に抜粋を 2 行で出す (ホームの新着記事、Figma v5) */
  showExcerpt?: boolean;
};

/** サムネイルの大きさ。表示 (className) と取得する画像の幅 (sizes) を同じ所で揃える。md 未満は小さく出す */
const THUMB: Record<Variant, { px: number; sizes: string; className: string }> = {
  default: { px: 80, sizes: '(min-width: 768px) 80px, 64px', className: 'size-16 md:size-20' },
  feature: { px: 128, sizes: '(min-width: 768px) 128px, 96px', className: 'size-24 md:size-32' },
};

// 日本時間で出す (サーバーは UTC、ブラウザは日本時間で描くため、指定しないと表示がずれる)
const formatDate = (iso: string) => formatJstDate(iso, 'numeric');

export const ArticleCard = ({ article, variant = 'default', showExcerpt = false }: Props) => {
  const isFeature = variant === 'feature';
  const eyecatch = isArticleEyecatch(article.ogImage) ? article.ogImage : null;
  const thumb = THUMB[variant];

  return (
    <article
      className={`
        group relative overflow-hidden bg-article
        border border-article-line hover:border-article-muted
        transition-colors duration-200
        ${isFeature ? 'p-8 md:p-12' : 'p-6'}
      `}
    >
      <Link
        href={getArticleUrl(article)}
        className="block focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 focus-visible:ring-offset-article"
      >
        <div className="flex items-start gap-4">
          {eyecatch && (
            <Image
              src={eyecatch}
              alt=""
              width={thumb.px}
              height={thumb.px}
              sizes={thumb.sizes}
              className={`shrink-0 rounded-md border border-article-line object-cover ${thumb.className}`}
            />
          )}
          <div className="flex min-w-0 flex-col gap-2">
            {/*
              メタ行 (日付 ・ 署名) を見出しの上に置く。v6 の記事カードの構成。
              署名は記事の索引を読む時に編集部の名前に揃えてある (`lib/mdx/articles.ts`)
            */}
            <div className="flex items-center gap-2 text-xs text-article-muted">
              <time className="font-numeric tabular-nums tracking-wide" dateTime={article.date}>
                {formatDate(article.date)}
              </time>
              <span aria-hidden="true">・</span>
              <span>{article.author}</span>
            </div>

            <h3
              className={`font-body font-bold leading-snug text-article-ink transition-colors group-hover:text-primary-700 ${
                isFeature ? 'text-2xl md:text-4xl/10' : 'text-lg md:text-xl/7'
              }`}
            >
              {article.title}
            </h3>
            {showExcerpt && article.excerpt && (
              <p className="line-clamp-2 text-sm leading-relaxed text-article-muted">{article.excerpt}</p>
            )}
          </div>
        </div>
      </Link>
    </article>
  );
};

export default ArticleCard;
