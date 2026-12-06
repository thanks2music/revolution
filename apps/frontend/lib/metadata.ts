/**
 * Metadata Utility
 * SEO最適化のためのメタデータ生成ヘルパー
 */

import { Metadata } from 'next';
import { env } from './env';

/**
 * サイトの基本情報
 */
export const siteConfig = {
  name: env.NEXT_PUBLIC_SITE_NAME,
  description: env.NEXT_PUBLIC_SITE_DESCRIPTION,
  url: env.NEXT_PUBLIC_SITE_URL || 'https://example.com',
  ogImage: '/og-image.png', // デフォルトのOG画像
  twitterHandle: '@anime_events_X',
  xUrl: 'https://x.com/anime_events_X',
  instagramUrl: 'https://www.instagram.com/anime_events_com/',
};

/**
 * 記事の署名。どの記事も、MDX の author の値によらず一律でこの名前を出す (2026-11-29 BOSS 確定)
 */
export const EDITORIAL_AUTHOR = `${siteConfig.name}編集部`;

/**
 * 🔴 サイトを検索エンジンに載せるか (公開のスイッチ)。**現在 `false` = サイト全体を noindex**。
 *
 * 公開 (noindex の解除) の条件は one-more-time の ADR-0002 (全画面の機能とデザインがそろい、
 * 記事の品質ゲートに合格してから)。それまでは記事も含めて、どのページも検索に載せない。
 *
 * 次の 3 つがこの値に揃う。公開する時は、ここを `true` にし、`vercel.json` の
 * `X-Robots-Tag` を `index, follow` に変える (テストが食い違いを止める):
 *
 * - 既定 (layout)・記事・コンテンツのページの robots メタ (`SITE_ROBOTS`)
 * - sitemap (`app/sitemap.ts`。公開までは空)
 * - 全レスポンスの `X-Robots-Tag` ヘッダー (`vercel.json`。JSON なので値を直書きしている)
 *
 * `follow` は残す (クロールは続けてもらい、公開した時に早く反映させる)。robots.txt で止めるのは
 * URL が無限にある `/search` だけ (`app/robots.ts`)。
 *
 * ログイン・マイページ・404・検索 (`/search`)・エリア (仮のページ。本実装で外す) は、
 * 公開した後も各ページの robots で noindex のまま。
 *
 * 型注釈を付けているのは、リテラル型に絞られると分岐が dead code 扱いになるため。
 */
export const SITE_INDEXABLE: boolean = false;

/** 公開の前後で変わる robots。layout・記事・コンテンツのページで共通に使う */
export const SITE_ROBOTS: NonNullable<Metadata['robots']> = SITE_INDEXABLE
  ? {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-video-preview': -1,
        'max-image-preview': 'large',
        'max-snippet': -1,
      },
    }
  : { index: false, follow: true };

/**
 * 基本メタデータを生成
 */
export function generateBasicMetadata(): Metadata {
  return {
    metadataBase: new URL(siteConfig.url),
    title: {
      default: siteConfig.name,
      template: `%s | ${siteConfig.name}`,
    },
    description: siteConfig.description,
    keywords: ['コラボカフェ', 'ポップアップストア', 'アニメイベント', '推し活', 'コラボイベント'],
    authors: [{ name: siteConfig.name }],
    creator: siteConfig.name,
    publisher: siteConfig.name,
    formatDetection: {
      email: false,
      address: false,
      telephone: false,
    },
    openGraph: {
      type: 'website',
      locale: 'ja_JP',
      url: siteConfig.url,
      siteName: siteConfig.name,
      title: siteConfig.name,
      description: siteConfig.description,
      images: [
        {
          url: siteConfig.ogImage,
          width: 1200,
          height: 630,
          alt: siteConfig.name,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      site: siteConfig.twitterHandle,
      creator: siteConfig.twitterHandle,
      title: siteConfig.name,
      description: siteConfig.description,
      images: [siteConfig.ogImage],
    },
    robots: SITE_ROBOTS,
    verification: {
      // Google Search Console検証用（必要に応じて環境変数化）
      // google: 'your-google-verification-code',
    },
  };
}

/**
 * 記事ページのメタデータを生成
 */
export function generateArticleMetadata({
  title,
  description,
  publishedTime,
  modifiedTime,
  authors,
  tags,
  imageUrl,
  slug,
  path,
}: {
  title: string;
  description: string;
  publishedTime?: string;
  modifiedTime?: string;
  authors?: string[];
  tags?: string[];
  imageUrl?: string;
  slug: string;
  path?: string;
}): Metadata {
  const canonicalPath = path ?? `/articles/${slug}`;
  const url = `${siteConfig.url}${canonicalPath}`;
  const ogImage = imageUrl || siteConfig.ogImage;

  return {
    title,
    description,
    keywords: tags,
    authors: authors?.map((name) => ({ name })),
    // layout から継がれるが、記事も公開のスイッチに従うことを明示する
    robots: SITE_ROBOTS,
    openGraph: {
      type: 'article',
      locale: 'ja_JP',
      url,
      siteName: siteConfig.name,
      title,
      description,
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
      publishedTime,
      modifiedTime,
      authors,
      tags,
    },
    twitter: {
      card: 'summary_large_image',
      site: siteConfig.twitterHandle,
      creator: siteConfig.twitterHandle,
      title,
      description,
      images: [ogImage],
    },
  };
}

/**
 * 記事以外のコンテンツページ (開催 / 企画 / 作品 / 会場) のメタデータを生成。
 *
 * ## なぜ専用の関数を足したか (PR #303 レビュー指摘)
 *
 * 既存の記事 / カテゴリページは本モジュール経由で openGraph / twitter /
 * canonical (`og:url`) を出しているのに、S2 で新設したページは
 * `title` + `description` しか返しておらず、**OG 画像も canonical も無い**状態だった。
 * SEO が主要な流入経路である以上、ページ種別が増えるたびに素の `Metadata` を
 * 手書きすると、こうした欠落が静かに増える。
 *
 * `generateArticleMetadata` を流用しないのは `og:type` が `article` 固定で、
 * 開催・企画は記事ではないため (`website` が妥当)。
 *
 * @param path - canonical パス。**先頭スラッシュ付きの絶対パス**を渡す
 */
export function generateContentMetadata({
  title,
  description,
  path,
  imageUrl,
}: {
  title: string;
  description: string;
  path: string;
  imageUrl?: string;
}): Metadata {
  const url = `${siteConfig.url}${path}`;
  const ogImage = imageUrl || siteConfig.ogImage;

  return {
    title,
    description,
    alternates: { canonical: url },
    // 公開まではサイト全体と同じく noindex (`SITE_INDEXABLE`)。
    // 2026-08-25 から S2 のルート群だけを noindex にしていたが、公開の条件が
    // サイト全体で 1 つになった (ADR-0002) ので、記事と同じスイッチにまとめた
    robots: SITE_ROBOTS,
    openGraph: {
      type: 'website',
      locale: 'ja_JP',
      url,
      siteName: siteConfig.name,
      title,
      description,
      images: [{ url: ogImage, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      site: siteConfig.twitterHandle,
      creator: siteConfig.twitterHandle,
      title,
      description,
      images: [ogImage],
    },
  };
}

/**
 * JSON-LD構造化データ: WebSite
 */
export function generateWebSiteSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: siteConfig.name,
    description: siteConfig.description,
    url: siteConfig.url,
    // SNS プロフィールとサイトのエンティティを紐付ける (schema.org 標準)
    sameAs: [siteConfig.xUrl, siteConfig.instagramUrl],
    // NOTE: SearchAction は意図的に持たない。/search ルートが存在しないため、
    // 宣言すると構造化データが実在しないエンドポイントを主張することになる。
    // 検索機能 (mvp-definition.md C-1-a) の実装時に追加する。
  };
}
