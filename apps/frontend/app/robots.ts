/**
 * Robots.txt Generation
 * Next.js 14 App Router の robots 規約に従った実装
 *
 * 検索の結果 (`/search`) は、絞り込みの組み合わせごとに URL が増える。bot が辿り続けると
 * 関数の呼び出しが際限なく増えるので、クロール自体を止める (2026-12)。
 * サイト全体の noindex は robots.txt ではなく、メタタグと X-Robots-Tag で行う
 * (`lib/metadata.ts` の `SITE_INDEXABLE`)。クロールを止めると noindex が読まれない
 *
 * `Disallow: /search` は前方一致で、`/search` で始まるパスをすべて止める (`/search-tips` なども)。
 * `/search$` のような終端の指定は Google 以外のクローラーが解釈するとは限らないので使わない。
 * `/search` で始まるページを足す時は、ここを見直す
 */

import { MetadataRoute } from 'next';
import { siteConfig } from '@/lib/metadata';

export default function robots(): MetadataRoute.Robots {
  const baseUrl = siteConfig.url;

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/api/',           // APIルートをクロール対象外
          '/_next/',         // Next.jsの内部ファイル
          '/admin/',         // 管理画面（存在する場合）
          '/search',         // 検索の結果。絞り込みの組み合わせで URL が無限にある
        ],
      },
      {
        userAgent: 'Googlebot',
        allow: '/',
        // Googlebot はこのグループだけを読む (`*` のグループは読まない) ので、/search もここに書く
        disallow: ['/api/', '/_next/', '/search'],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
