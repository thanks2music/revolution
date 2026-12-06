/**
 * サイト全体の検索 `/search` (Figma の 2. 検索結果 / 一覧・2-A・2-0・2-0b・2-B、one-more-time #427)。
 *
 * 語で作品・企画・会場・開催・口コミを探し、開催を状態・エリア・種別・作品で絞り込む。
 * 語が空なら開催の一覧として使う。仕様は #427 のコメント (Q1〜Q25) が正本。
 * `?q=` などを読むので毎回サーバーで組み立てる (開催の全件は `loadSearchIndex` が 2 分ごとに読み直す)。
 * 検索の結果のページは検索エンジンに載せない (noindex、sitemap にも入れない)
 */
import * as Sentry from '@sentry/nextjs';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { EmptyState } from '@/components/molecules/EmptyState';
import { ReviewExcerptCard } from '@/components/molecules/reviews/ReviewExcerptCard';
import { SearchBox } from '@/components/organisms/search/SearchBox';
import {
  ActiveFilterChips,
  SearchFilterPanel,
  type ActiveChip,
  type FacetGroup,
} from '@/components/organisms/search/SearchFilters';
import { SearchFilterSheet } from '@/components/organisms/search/SearchFilterSheet';
import { SearchResultCard } from '@/components/organisms/search/SearchResultCard';
import { SearchSections } from '@/components/organisms/search/SearchSections';
import Layout from '@/components/templates/Layout';
import { generateContentMetadata } from '@/lib/metadata';
import { withCardRatings } from '@/lib/reviews/card-rating';
import { listReviewExcerpts, type ReviewExcerpt } from '@/lib/reviews/excerpts';
import { getTitleReviewsPath, REVIEWS_PATH } from '@/lib/reviews/paths';
import {
  FACET_KEYS,
  hasFacetFilters,
  parseSearchParams,
  SEARCH_PATH,
  SEARCH_SORTS,
  searchHref,
  SORT_LABELS,
  toggled,
  type SearchState,
} from '@/lib/search/params';
import { toSearchTerms } from '@/lib/search/normalize';
import { loadSearchIndex } from '@/lib/search/queries';
import { reviewScope, singleMatchedTitleSlug } from '@/lib/search/reviews';
import { pageOf, searchSite, type SearchResult } from '@/lib/search/search';
import { createPublicClient } from '@/lib/supabase/public';
import type { PageProps } from '@/types/page-props';

/** 口コミの節に出す件数 (抜粋と同じ 2 件)。何も当たらない時の新着は 3 件 */
const REVIEW_LIMIT = 2;
const LATEST_REVIEW_LIMIT = 3;

export async function generateMetadata(props: PageProps<Record<string, never>>): Promise<Metadata> {
  const state = parseSearchParams(await props.searchParams);
  // 記号だけの語 (照合に使える語が無い) は、語が無い時と同じ題にする
  const q = state && toSearchTerms(state.q).length > 0 ? state.q : '';
  return {
    ...generateContentMetadata({
      title: q ? `「${q}」の検索結果` : '開催をさがす',
      description: '作品名・イベント名・会場から、コラボイベントの開催と口コミを探せます。',
      path: SEARCH_PATH,
    }),
    // 検索の結果のページは、条件ごとに中身の薄いページになるので載せない (回遊は辿らせる)。
    // 絞り込みは組み合わせが無限にあるので、クローラーには辿らせない: 条件を変えるリンクは
    // rel="nofollow"、robots.txt で /search を disallow (app/robots.ts)。
    // robots.txt で止めているので、この noindex は Google には読まれない (保険として残す)。
    // 外からリンクされると URL だけが検索に出ることはあるが、クロールを止めるほうを優先した
    robots: { index: false, follow: true },
  };
}

type ReviewBlock = { heading: string; reviews: ReviewExcerpt[]; moreHref: string; moreLabel: string };

/**
 * 口コミの節 (#427 の Q18・Q19)。どの開催から引くかは `reviewScope` が決める。ネタバレの口コミは出さない。
 * 口コミは補助なので、読めなくてもページは出す (Sentry に送り、節を出さない)
 */
async function loadReviewBlock(result: SearchResult, state: SearchState): Promise<ReviewBlock | null> {
  const scope = reviewScope(result, hasFacetFilters(state));
  try {
    if (scope.kind === 'latest') {
      const page = await listReviewExcerpts({ excludeSpoilers: true, limit: LATEST_REVIEW_LIMIT, withCount: false });
      if (!page || page.reviews.length === 0) return null;
      return { heading: '新着の口コミ', reviews: page.reviews, moreHref: REVIEWS_PATH, moreLabel: '口コミの一覧へ →' };
    }
    // 当たった作品がちょうど 1 つならその作品の口コミ、それ以外は新着の口コミ
    const titleSlug = singleMatchedTitleSlug(result);
    const moreHref = titleSlug ? getTitleReviewsPath(titleSlug) : REVIEWS_PATH;
    const page = await listReviewExcerpts({
      occurrenceIds: scope.occurrenceIds,
      excludeSpoilers: true,
      limit: REVIEW_LIMIT,
      // 件数を出すのは、当たった開催を切らずに渡せた時だけ
      withCount: scope.kind === 'results' && !scope.truncated,
    });
    if (!page || page.reviews.length === 0) return null;
    if (scope.kind === 'unfiltered') {
      return { heading: '絞り込みを外すと、こんな口コミがあります', reviews: page.reviews, moreHref, moreLabel: 'もっと見る →' };
    }
    return {
      heading: scope.truncated ? '口コミ' : `口コミ (${page.total})`,
      reviews: page.reviews,
      moreHref,
      moreLabel: '口コミをもっと見る →',
    };
  } catch (error) {
    Sentry.captureException(error, { tags: { page: 'search', section: 'reviews' } });
    return null;
  }
}

function facetGroups(result: SearchResult, state: SearchState): FacetGroup[] {
  return FACET_KEYS.map(key => ({
    key,
    options: result.facets[key].map(option => ({
      ...option,
      href: searchHref(state, { [key]: toggled(state[key], option.value) }),
    })),
  }));
}

function activeChips(result: SearchResult, state: SearchState): ActiveChip[] {
  return result.activeFilters.map(filter => ({
    label: filter.label,
    removeHref: searchHref(state, { [filter.key]: state[filter.key].filter(value => value !== filter.value) }),
  }));
}

/** 絞り込みをすべて外した URL (語と並び替えは残す)。絞り込みが無ければ null */
function clearFiltersHref(state: SearchState): string | null {
  return hasFacetFilters(state)
    ? searchHref(state, { status: [], pref: [], type: [], title: [] })
    : null;
}

function ReviewSection({ block }: { block: ReviewBlock }) {
  return (
    <section aria-labelledby="search-reviews-heading" className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="search-reviews-heading" className="font-display text-[15px] font-bold text-ink-strong">
          {block.heading}
        </h2>
        <Link href={block.moreHref} className="shrink-0 text-xs font-bold text-primary-700 hover:underline">
          {block.moreLabel}
        </Link>
      </div>
      <ul className="grid gap-2.5 md:grid-cols-2">
        {block.reviews.map(review => (
          <li key={review.id}>
            <ReviewExcerptCard review={review} clampBody />
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-ink-muted">ネタバレを含む口コミは、ここには出しません</p>
    </section>
  );
}

/** 開催が 0 件の時の案内 (#427 の Q11)。上の節に作品が出ている時は、作品ページへのボタンを重ねて出さない */
function NoResults({
  result,
  state,
  clearHref,
}: {
  result: SearchResult;
  state: SearchState;
  clearHref: string | null;
}) {
  if (clearHref) {
    const only = result.activeFilters.length === 1 ? result.activeFilters[0] : null;
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-(--line-soft) bg-bg-elevated px-4 py-6 text-center">
        <p className="font-display font-bold text-ink-strong">条件に合う開催はありません</p>
        <p className="text-xs text-ink-body">絞り込みを外すと、ほかの開催とその口コミも見られます。</p>
        <Link
          href={clearHref}
          scroll={false}
          rel="nofollow"
          className="w-full max-w-sm rounded-xl bg-primary-strong py-3 font-display text-sm font-bold text-white hover:bg-primary-strong-hover"
        >
          {only ? `「${only.label}」を外す` : '絞り込みをすべて外す'}
        </Link>
      </div>
    );
  }
  if (result.terms.length === 0) return <EmptyState message="まだ開催がありません。" />;
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-(--line-soft) bg-bg-elevated px-4 py-6 text-center">
      <p className="font-display font-bold text-ink-strong">「{state.q}」に当たる開催はありません</p>
      <p className="text-xs text-ink-body">別の言葉で探してください。作品名は略さずに入れると見つかりやすくなります。</p>
    </div>
  );
}

/** 並び替え (Figma の 2. 検索結果・2-PC)。リンクのチップなので、押した時だけ移る */
function SortChips({ state, className }: { state: SearchState; className: string }) {
  return (
    <nav aria-label="並び替え" className={`flex-wrap gap-1.5 ${className}`}>
      {SEARCH_SORTS.map(sort => (
        <Link
          key={sort}
          href={searchHref(state, { sort })}
          scroll={false}
          rel="nofollow"
          aria-current={state.sort === sort ? 'true' : undefined}
          className={`inline-flex min-h-7 items-center rounded-full border px-3 text-xs ${
            state.sort === sort
              ? 'border-primary-500 bg-primary-50 font-bold text-primary-700'
              : 'border-(--line-soft) bg-bg-elevated text-ink-body'
          }`}
        >
          {SORT_LABELS[sort]}
        </Link>
      ))}
    </nav>
  );
}

function Pager({ state, totalPages }: { state: SearchState; totalPages: number }) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="ページ" className="flex items-center justify-between gap-4 text-sm font-bold">
      {state.page > 1 ? (
        <Link href={searchHref(state, { page: state.page - 1 })} rel="nofollow" className="text-primary-700 hover:underline">
          ← 前のページ
        </Link>
      ) : (
        <span />
      )}
      <span className="font-numeric text-xs tabular-nums text-ink-muted">
        {state.page} / {totalPages}
      </span>
      {state.page < totalPages ? (
        <Link href={searchHref(state, { page: state.page + 1 })} rel="nofollow" className="text-primary-700 hover:underline">
          次のページ →
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

export default async function SearchPage(props: PageProps<Record<string, never>>) {
  const state = parseSearchParams(await props.searchParams);
  if (!state) notFound();

  const result = searchSite(await loadSearchIndex(), state);
  const paged = pageOf(result.occurrences, state.page);
  if (!paged) notFound();

  const [cards, reviewBlock] = await Promise.all([
    paged.items.length > 0 ? withCardRatings(createPublicClient(), paged.items) : Promise.resolve([]),
    loadReviewBlock(result, state),
  ]);
  const groups = facetGroups(result, state);
  const chips = activeChips(result, state);
  const clearHref = clearFiltersHref(state);
  const total = result.occurrences.length;

  return (
    // 上の余白は自前で持つ (SP は検索欄をヘッダーのすぐ下に置く。Figma の 2. 検索結果)
    <Layout hidePt>
      <div className="w-main mx-auto flex flex-col gap-5 pt-4 pb-10 md:grid md:grid-cols-[15rem_1fr] md:items-start md:gap-6 md:pt-8">
        <SearchFilterPanel groups={groups} clearHref={clearHref} />

        <div className="flex min-w-0 flex-col gap-5">
          {/* SP は上部に検索欄 (PC はヘッダーの検索欄を使う) */}
          <div className="md:hidden">
            <SearchBox
              key={state.q}
              variant="page"
              id="search-page-q"
              label="検索の言葉を変える"
              defaultValue={state.q}
            />
          </div>

          <SearchSections result={result} />

          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3">
              <h1 className="font-display text-lg font-bold text-ink-strong md:text-xl">
                {result.terms.length > 0 ? `「${state.q}」の開催` : 'すべての開催'}{' '}
                <span className="font-numeric tabular-nums">{total}</span>
                <span className="text-sm">件</span>
              </h1>
              {/* PC の並び替えは見出しの右 (Figma の 2-PC)。セレクトにしない: 選んだ瞬間に移ると、キーボードで
                  選び直すたびにページが移ってしまう (WCAG 3.2.2。2026-11-30 BOSS 確定) */}
              <SortChips state={state} className="hidden md:flex" />
            </div>
            <ActiveFilterChips chips={chips} clearHref={clearHref} />
            <SearchFilterSheet groups={groups} total={total} clearHref={clearHref} />
            {/* SP の並び替えは、絞り込みの欄の下 (Figma の 2. 検索結果) */}
            <SortChips state={state} className="flex md:hidden" />
          </div>

          {total === 0 && <NoResults result={result} state={state} clearHref={clearHref} />}
          {reviewBlock && <ReviewSection block={reviewBlock} />}

          {cards.length > 0 && (
            <ul className="grid gap-3 lg:grid-cols-2">
              {cards.map(card => (
                <li key={card.id}>
                  <SearchResultCard occurrence={card} rating={card.rating} />
                </li>
              ))}
            </ul>
          )}
          <Pager state={state} totalPages={paged.totalPages} />
        </div>
      </div>
    </Layout>
  );
}
