/**
 * Sitemap Generation
 * Next.js 14 App Router の sitemap 規約に従った実装
 *
 * ## 記事以外のコンテンツも載せる (2026-08-14 追加、PR #303 レビュー指摘)
 *
 * S2 で追加した開催・企画ページが sitemap から漏れていた。SEO が主要な流入
 * 経路である以上、**ページ種別を増やしたら sitemap にも足す**必要がある。
 * `generateStaticParams` と同じ列挙関数を使い回すことで、片方だけ増える状態を防ぐ。
 *
 * ## 🔴 種別ごとに独立して劣化させる (2026-08-14、レビュー指摘で是正)
 *
 * 以前は記事と DB 由来ページを**同じ try/catch で囲んでいた**。
 * `listEventParams` / `listOccurrenceParams` は DB エラーで throw する設計
 * (`lib/supabase/paginate.ts`) なので、Supabase の一時障害が起きると
 * **取得済みの記事一覧まで sitemap から丸ごと消えていた**。
 *
 * 「開催・企画の取得に失敗しても記事の sitemap は残す」という意図をコメントに
 * 書きながら、実装がそうなっていなかった。種別ごとに try/catch を分け、
 * 片方の失敗がもう片方を巻き込まない形にする。
 *
 * ⚠️ 資格情報を持たないビルド (CI) では列挙関数が 0 件を返すため、
 *    sitemap から開催・企画が消える。CI は sitemap の中身を検証しないので
 *    実害はないが、**「本番で 0 件」と「CI で 0 件」は原因が別**である点に注意
 *    (`lib/supabase/public.ts` の `hasPublicSupabaseCredentials` 参照)。
 */

import * as Sentry from '@sentry/nextjs';
import { MetadataRoute } from 'next';
import { SITE_INDEXABLE, siteConfig } from '@/lib/metadata';
import { loadUpdates } from '@/lib/updates/posts';
import { getEventTypeUrl, getEventUrl, getOccurrenceUrl } from '@/lib/event/event-url';
import { listEventParams } from '@/lib/event/queries';
import { getAllArticles, getArticleUrl } from '@/lib/mdx/articles';
import { listOccurrenceParams } from '@/lib/occurrence/queries';
import { listTitleParams } from '@/lib/title/queries';
import {
  getTitleArticlesUrl,
  getTitleOccurrencesUrl,
  getTitleUrl,
} from '@/lib/title/title-url';
import { listVenueParams } from '@/lib/venue/queries';
import { getVenueUrl } from '@/lib/venue/venue-url';

/**
 * 記事ページ (fs 由来)。
 *
 * 失敗しても DB 由来のページは返せるよう、ここで閉じて空配列に倒す。
 */
function buildArticlePages(baseUrl: string): MetadataRoute.Sitemap {
  try {
    return getAllArticles().map((article) => ({
      url: `${baseUrl}${getArticleUrl(article)}`,
      // 更新した記事は更新日を伝える (公開日 date は変えない)
      lastModified: new Date(article.updated || article.date || Date.now()),
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    }));
  } catch (error) {
    // 黙って 0 件にしない。sitemap から記事が消えるのは SEO 上の事故。
    console.error('サイトマップ生成エラー (記事):', error);
    Sentry.captureException(error, { tags: { sitemap: 'articles' } });
    return [];
  }
}

/**
 * 種別の一覧・企画・開催ページ (DB 由来)。
 *
 * 種別の一覧 (`/{種別}`) は**企画が 1 件以上ある種別だけ**載せる。企画 0 件の種別も
 * ページ自体は空状態で存在するが、中身の無いページを検索エンジンへ送らないため。
 * 種別の集合は企画の列挙から導出する (別クエリを持たない)。
 *
 * 失敗しても記事の sitemap は返せるよう、ここで閉じて空配列に倒す。
 */
async function buildDatabasePages(baseUrl: string): Promise<MetadataRoute.Sitemap> {
  try {
    // 企画は開催の列挙から導出される (`lib/event/queries.ts` の `listEventParams`)。
    const [eventParams, occurrenceParams] = await Promise.all([
      listEventParams(),
      listOccurrenceParams(),
    ]);

    // 静的パラメータ ({ event_type, id }) を URL ヘルパの形へ。
    const toEvent = (param: { event_type: string; id: string }) => ({
      id: param.id,
      primaryCategory: { slug: param.event_type },
    });

    const eventTypes = [...new Set(eventParams.map((param) => param.event_type))];

    return [
      ...eventTypes.map((eventType) => ({
        url: `${baseUrl}${getEventTypeUrl(eventType)}`,
        lastModified: new Date(),
        changeFrequency: 'daily' as const,
        // `/events` (全種別の一覧) と同じ扱い。
        priority: 0.8,
      })),
      ...eventParams.map((param) => ({
        url: `${baseUrl}${getEventUrl(toEvent(param))}`,
        lastModified: new Date(),
        changeFrequency: 'daily' as const,
        // 企画は開催をまとめる回遊のハブなので記事より少し高く置く。
        priority: 0.9,
      })),
      ...occurrenceParams.map((param) => ({
        url: `${baseUrl}${getOccurrenceUrl(toEvent(param), param.occurrence_slug)}`,
        lastModified: new Date(),
        // 状態 (開催中 / 終了) が日付で変わるので、記事より更新頻度を高く申告する。
        changeFrequency: 'daily' as const,
        priority: 0.8,
      })),
    ];
  } catch (error) {
    console.error('サイトマップ生成エラー (企画・開催):', error);
    Sentry.captureException(error, { tags: { sitemap: 'events' } });
    return [];
  }
}

/**
 * 作品ハブ + 集約ビュー (DB 由来)。
 *
 * 生成対象は `generateStaticParams` (`listTitleParams`) と同じ「titles マスタの
 * 全 slug」。カテゴリ絞り込み (`/titles/{slug}/articles/{category}`) は
 * **意図的に載せない** — 記事一覧の絞り込みビューで、載っている記事の canonical
 * は `/articles/{ULID}` にあるため、sitemap 上の発見経路としては記事一覧までで
 * 足りる (チップ経由でクロール可能)。
 */
async function buildTitlePages(baseUrl: string): Promise<MetadataRoute.Sitemap> {
  try {
    const titleParams = await listTitleParams();

    return titleParams.flatMap((param) => [
      {
        url: `${baseUrl}${getTitleUrl(param.slug)}`,
        lastModified: new Date(),
        // 開催の状態 (開催中 / 終了) が日付で変わるハブなので daily。
        changeFrequency: 'daily' as const,
        // 企画と同じく回遊のハブなので記事より少し高く置く。
        priority: 0.9,
      },
      {
        url: `${baseUrl}${getTitleArticlesUrl(param.slug)}`,
        lastModified: new Date(),
        changeFrequency: 'weekly' as const,
        priority: 0.6,
      },
      {
        url: `${baseUrl}${getTitleOccurrencesUrl(param.slug)}`,
        lastModified: new Date(),
        changeFrequency: 'daily' as const,
        priority: 0.6,
      },
    ]);
  } catch (error) {
    console.error('サイトマップ生成エラー (作品):', error);
    Sentry.captureException(error, { tags: { sitemap: 'titles' } });
    return [];
  }
}

/**
 * 会場ページ (DB 由来)。
 *
 * 生成対象は `generateStaticParams` (`listVenueParams`) と同じ「venues マスタの
 * 全 slug」。開催 0 件の会場も載せる (ページ自体は空状態で常に存在する)。
 */
async function buildVenuePages(baseUrl: string): Promise<MetadataRoute.Sitemap> {
  try {
    const venueParams = await listVenueParams();

    return venueParams.map((param) => ({
      url: `${baseUrl}${getVenueUrl(param.slug)}`,
      lastModified: new Date(),
      // 開催の状態 (開催中 / 終了) が日付で変わるので daily。
      changeFrequency: 'daily' as const,
      // 回遊ハブだが開催 0 件のページも多いので、作品・企画 (0.9) より下に置く。
      priority: 0.7,
    }));
  } catch (error) {
    console.error('サイトマップ生成エラー (会場):', error);
    Sentry.captureException(error, { tags: { sitemap: 'venues' } });
    return [];
  }
}

/**
 * S2 ルート群 (`/titles` `/venues` `/{種別}` の配下) のエントリを列挙する。
 * テストから直接呼ぶために export している (PR #303 で直した「S2 ページが sitemap から黙って漏れる」の回帰テスト)。
 */
export async function buildS2Pages(baseUrl: string): Promise<MetadataRoute.Sitemap> {
  return [
    ...(await buildDatabasePages(baseUrl)),
    ...(await buildTitlePages(baseUrl)),
    ...(await buildVenuePages(baseUrl)),
  ];
}

/**
 * 🔴 sitemap は公開のスイッチ (`lib/metadata.ts` の `SITE_INDEXABLE`) に従う。**公開までは空**。
 * noindex の URL を sitemap に載せると、Search Console が「送信された URL に noindex タグが追加されています」と警告する。
 *
 * 公開した後の注意: **`app/sitemap.ts` はビルド時固定** (`revalidate` 未指定 = 無期限キャッシュ、
 * build manifest で `initialRevalidateSeconds=false` を実測)。新しい URL を載せ続けるには `export const revalidate` が要る。
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!SITE_INDEXABLE) return [];

  const baseUrl = siteConfig.url;

  // 静的ページ。try/catch を持たない。アップデート情報 (`loadUpdates`) はファイルを読み、
  // 壊れた MDX ではわざと throw してビルドを止めるので、ここで握りつぶさない。
  // `/titles` / `/events` の一覧ページは中身が DB 由来でも**ページ自体は常に
  // 存在する** (0 件でも空状態を描く) のでここに置く。
  const staticPages: MetadataRoute.Sitemap = [
    { url: baseUrl, lastModified: new Date(), changeFrequency: 'daily', priority: 1.0 },
    { url: `${baseUrl}/titles`, lastModified: new Date(), changeFrequency: 'daily', priority: 0.8 },
    { url: `${baseUrl}/events`, lastModified: new Date(), changeFrequency: 'daily', priority: 0.8 },
    { url: `${baseUrl}/venues`, lastModified: new Date(), changeFrequency: 'daily', priority: 0.8 },
    { url: `${baseUrl}/about`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.5 },
    { url: `${baseUrl}/privacy`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.3 },
    { url: `${baseUrl}/terms`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.3 },
    { url: `${baseUrl}/guidelines`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.3 },
    { url: `${baseUrl}/updates`, lastModified: new Date(), changeFrequency: 'weekly', priority: 0.4 },
    // アップデート情報はリポジトリの MDX なので、壊れていればビルドで止まる (記事のように握りつぶさない)
    ...loadUpdates().map((post) => ({
      url: `${baseUrl}/updates/${post.slug}`,
      lastModified: new Date(post.date),
      changeFrequency: 'yearly' as const,
      priority: 0.3,
    })),
  ];

  return [...staticPages, ...buildArticlePages(baseUrl), ...(await buildS2Pages(baseUrl))];
}
