import Layout from '@/components/templates/Layout';
import { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { getAllArticles } from '@/lib/mdx/articles';
import { ArticleCard } from '@/components/molecules/ArticleCard';
import { OngoingOccurrenceCard } from '@/components/molecules/OngoingOccurrenceCard';
import { ReviewExcerptCard } from '@/components/molecules/reviews/ReviewExcerptCard';
import { SectionHeader } from '@/components/molecules/SectionHeader';
import {
  listOngoingOccurrences,
  ONGOING_RAIL_LIMIT,
  pickOngoingTitles,
} from '@/lib/home/queries';
import { HOME_REVIEWS_LIMIT, listReviewExcerpts } from '@/lib/reviews/excerpts';
import { REVIEWS_PATH } from '@/lib/reviews/paths';
import { getTitleUrl } from '@/lib/title/title-url';
import * as Sentry from '@sentry/nextjs';
import { siteConfig } from '@/lib/metadata';
import { HeroIntro } from '@/components/organisms/home/HeroIntro';
import { ReviewTicker } from '@/components/organisms/home/ReviewTicker';
import { toReviewTickerItems } from '@/lib/home/review-ticker';
import { CATCH_COPY_LONG, TAGLINE } from '@/lib/site-copy';
import { ExploreBlock } from '@/components/organisms/home/ExploreBlock';
import { buildExploreHints } from '@/lib/home/explore';

export const revalidate = 120; // ISR

/** ホームの新着記事の件数 (Figma v5、PC は 3 列 × 2 段。2026-11-29 BOSS 確定) */
const HOME_ARTICLES_LIMIT = 6;

/** ホームの節の見出しの右に置く「すべて見る →」 */
function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="font-display inline-flex items-center gap-1 text-xs tracking-wide text-primary-600 transition-colors hover:text-primary-700 md:text-sm"
    >
      {children}
      <span aria-hidden="true">→</span>
    </Link>
  );
}

// トップは root layout と同一セグメントのため `title.template` が適用されない。
// 他ページと違いサイト名を自分で持つ必要があるので、リテラルではなく
// `siteConfig.name` から組み立てて供給元を 1 本に保つ。
//
// 語順が他ページと逆 (トップ = サイト名が先 / 他 = `%s | サイト名` で後) なのは
// 意図的。トップはブランド名で検索された時の受け皿なので先頭に置き、
// 下層はページ固有の内容を先頭に置いて一覧での識別性を優先する。
export const metadata: Metadata = {
  title: `${siteConfig.name} | 推し作品の体験と思い出を記録・レビュー・口コミ`,
  description:
    '推し活イベントに行った体験・思い出を記録・レビュー・口コミできるアニイベ。コラボカフェやポップアップなど、アニメ・漫画・映画・音楽のイベント情報も掲載！',
};

export default async function Home() {
  const latestArticles = getAllArticles(HOME_ARTICLES_LIMIT);
  // 開催中は rail とピックアップ作品の**両方**が使うので 1 回だけ引く
  // (`pickOngoingTitles` は純粋関数で、同じ `occurrence_view` を 2 周しない)。
  const [ongoing, latestReviews] = await Promise.all([
    listOngoingOccurrences(),
    // 新着の口コミ (one-more-time #173)。読めなくてもトップは出す (帯だけを出さない)
    listReviewExcerpts({ limit: HOME_REVIEWS_LIMIT, withCount: false }).then(
      page => page?.reviews ?? [],
      error => {
        Sentry.captureException(error, { tags: { query: 'home_review_excerpts' } });
        return [];
      }
    ),
  ]);
  // ピックアップ作品は**全件**から数える (rail の表示上限で集計が歪まないように)。
  const titlePicks = pickOngoingTitles(ongoing);
  const railOccurrences = ongoing.slice(0, ONGOING_RAIL_LIMIT);
  const tickerItems = toReviewTickerItems(latestReviews);
  const exploreHints = buildExploreHints(ongoing);
  const { firstLine, secondLine } = CATCH_COPY_LONG;


  return (
    <Layout hidePt headerVariant="home">
      {/*
        ヒーロー (Figma のホーム「Hero (キャッチコピー + 口コミの帯)」、2026-11-29 BOSS 確定の案 C)。

        写真を使わず、キャッチコピー (長い版) を 1 文字ずつ出して見せる (`HeroIntro`、GSAP SplitText)。
        下にタグラインと、新着の口コミの断片が流れる帯を置く。口コミが 0 件の時は帯を出さない。
        ヘッダーはロゴだけ (`headerVariant="home"`): キャッチコピーの短い版を重ねて出さないため。
      */}
      <section className="w-main mx-auto pt-8 md:pt-14">
        <HeroIntro>
          <h1
            data-hero-copy
            className="text-center font-display text-[min(22px,5.8vw)]/[1.5] font-black text-ink-strong md:text-[40px]/[1.45]"
          >
            {firstLine}
            <br />
            {secondLine.before}
            <span className="text-primary-600">{secondLine.accent}</span>
            {secondLine.after}
          </h1>
          <p data-hero-after className="mt-3 text-center text-xs text-ink-muted md:mt-4 md:text-[15px]">
            {TAGLINE}
          </p>
          {tickerItems.length > 0 && (
            <div data-hero-after className="mt-4 md:mt-6">
              <ReviewTicker items={tickerItems} />
            </div>
          )}
        </HeroIntro>
      </section>

      {/*
        探す (Figma v5 のホーム): 検索欄と 4 つのタイル。ヒーローの直下に密着させ、ファーストビューに収める
        (間隔を空けると探す導線が押し出される。2026-08-22 BOSS 指摘)
      */}
      <section className="w-main mx-auto mt-4 md:mt-8">
        <h2 className="sr-only">探す</h2>
        <ExploreBlock hints={exploreHints} />
      </section>

      {/* 開催中 rail (Figma v5)。開催が 0 件のときはセクションごと出さない。 */}
      {ongoing.length > 0 && (
        <section className="mt-section-sp md:mt-section-pc">
          <div className="w-main mx-auto">
            <SectionHeader
              variant="compact"
              title="開催中"
              leading={<span aria-hidden="true" className="size-2 rounded-full bg-primary-500" />}
              action={<MoreLink href="/events">すべての企画</MoreLink>}
            />
          </div>
          {/*
            横スクロールの rail。`w-main` の外へ出して**画面端まで**スクロールさせ、
            左右に `w-main` と同じ余白を作る (器の中で切ると窮屈になるため)。
            `snap-x` でカード単位に止まる。
          */}
          <ul className="rail w-main mx-auto">
            {railOccurrences.map((occurrence) => (
              <li key={occurrence.id} className="snap-start">
                <OngoingOccurrenceCard occurrence={occurrence} rating={occurrence.rating} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/*
        新着の口コミ (Figma #1 `94:121`、one-more-time #173)。横に流れる帯で、ネタバレの口コミは本文を出さない。
        公開中の口コミが無いときは帯ごと出さない (⑨ R1 の 0 件)。
      */}
      {latestReviews.length > 0 && (
        <section className="mt-section-sp md:mt-section-pc" data-testid="home-latest-reviews">
          <div className="w-main mx-auto">
            <SectionHeader
              variant="compact"
              title="新着の口コミ"
              subtitle="行った人の声を、新しい順に"
              action={<MoreLink href={REVIEWS_PATH}>すべて見る</MoreLink>}
            />
          </div>
          <ul className="rail w-main mx-auto">
            {latestReviews.map(review => (
              <li key={review.id} className="w-68 shrink-0 snap-start">
                <ReviewExcerptCard review={review} clampBody />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/*
        新着記事 (Figma v5)。**クリーム地の帯**で「読み物」であることを面ごと区別する。
        新しい順に 6 件 (PC は 3 列 × 2 段) で、続きは記事一覧へ (2026-11-29 BOSS 確定)。
      */}
      {latestArticles.length > 0 && (
        <section className="mt-section-sp border-y border-article-line bg-article py-section-sp md:mt-section-pc md:py-section-pc">
          <div className="w-main mx-auto">
            <SectionHeader
              variant="compact"
              title="新着記事"
              badge={
                <span className="rounded-md border border-article-line px-1.5 py-0.5 text-[11px] text-article-muted">
                  読み物
                </span>
              }
              action={<MoreLink href="/articles">記事一覧</MoreLink>}
            />
            <ul className="grid gap-3 md:grid-cols-3">
              {latestArticles.map((article) => (
                <li key={article.slug}>
                  <ArticleCard article={article} showExcerpt />
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/*
        ピックアップ作品 (Figma v5)。「いま開催中の作品を開催数の多い順に最大 10 件」
        (2026-08-22 BOSS 確定。横スクロールで伸ばす)。開催中が 0 件ならセクションごと出さない。
      */}
      {titlePicks.length > 0 && (
        <section className="mt-section-sp md:mt-section-pc">
          <div className="w-main mx-auto">
            <SectionHeader
              variant="compact"
              title="ピックアップ作品"
              action={<MoreLink href="/titles">すべての作品</MoreLink>}
            />
          </div>
          <ul className="rail w-main mx-auto">
            {titlePicks.map((pick) => (
              <li key={pick.slug} className="snap-start">
                <Link
                  href={getTitleUrl(pick.slug)}
                  className="flex w-40 shrink-0 flex-col rounded-2xl border border-(--line-soft) bg-bg-elevated p-3 shadow-xs transition-colors hover:border-primary-300"
                >
                  <span className="font-display font-bold leading-snug text-ink-strong">
                    {pick.name}
                  </span>
                  <span className="mt-1 text-xs text-ink-muted">
                    開催中{' '}
                    <span className="font-numeric tabular-nums">{pick.ongoingCount}</span> 件
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Layout>
  );
}
