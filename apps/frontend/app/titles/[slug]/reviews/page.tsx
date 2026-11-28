/**
 * 作品の口コミの一覧 `/titles/{slug}/reviews` (Figma ⑨ R2、one-more-time #173)。#4 の「この作品の口コミを
 * すべて見る」の行き先。作品のすべての企画・会場の公開中の口コミを、新しい順に 20 件ずつ並べる。
 * `?page=` を読むので、毎回サーバーで組み立てる。
 */
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ReviewExcerptList } from '@/components/molecules/reviews/ReviewExcerptList';
import { ReviewsEmptyCard } from '@/components/molecules/reviews/ReviewsEmptyCard';
import Layout from '@/components/templates/Layout';
import { generateContentMetadata } from '@/lib/metadata';
import { listReviewExcerpts, REVIEW_LIST_PAGE_SIZE } from '@/lib/reviews/excerpts';
import {
  getTitleReviewsPath,
  parsePageParam,
  reviewPickerPathFor,
  withPage,
} from '@/lib/reviews/paths';
import { averageRating } from '@/lib/reviews/stats';
import { getTitleHubData } from '@/lib/title/queries';
import { getTitleUrl } from '@/lib/title/title-url';
import type { PageProps } from '@/types/page-props';

type TitleReviewsPageProps = PageProps<{ slug: string }>;

export async function generateMetadata(props: TitleReviewsPageProps): Promise<Metadata> {
  const { slug } = await props.params;
  const page = parsePageParam((await props.searchParams)?.page) ?? 1;
  const data = await getTitleHubData(slug);
  if (!data) return { title: '作品が見つかりません' };
  // 2 ページ目以降は、そのページ自身を正準にする (`/reviews` と同じ)
  return generateContentMetadata({
    title: `${data.title.name} の口コミ${page > 1 ? ` (${page} ページ目)` : ''}`,
    description: `${data.title.name} のコラボカフェ・イベントに行った人の口コミを、新しい順にまとめています。`,
    path: withPage(getTitleReviewsPath(data.title.slug), page),
  });
}

export default async function TitleReviewsPage(props: TitleReviewsPageProps) {
  const { slug } = await props.params;
  const page = parsePageParam((await props.searchParams)?.page);
  if (page === null) notFound();
  const data = await getTitleHubData(slug);
  if (!data) notFound();

  const { title, eventGroups } = data;
  const { reviews, total } = await listReviewExcerpts({
    eventIds: eventGroups.map(group => group.event.id),
    limit: REVIEW_LIST_PAGE_SIZE,
    offset: (page - 1) * REVIEW_LIST_PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil(total / REVIEW_LIST_PAGE_SIZE));
  if (page > totalPages) notFound();
  const average = averageRating(
    eventGroups.reduce((sum, group) => sum + group.event.ratingSum, 0),
    eventGroups.reduce((sum, group) => sum + group.event.ratingCount, 0)
  );

  return (
    <Layout>
      <article className="mx-auto w-main py-section-sp md:py-section-pc">
        <nav aria-label="パンくず" className="mb-6 text-sm text-ink-muted">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href="/" className="hover:underline">
                ホーム
              </Link>
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true">/</span>
              <Link href={getTitleUrl(title.slug)} className="hover:underline">
                {title.name}
              </Link>
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true">/</span>
              <span aria-current="page">口コミ</span>
            </li>
          </ol>
        </nav>

        <ReviewExcerptList
          heading={`${title.name}の口コミ`}
          countLabel={average !== null ? `${total}件 ・ ★${average.toFixed(1)}` : `${total}件`}
          subtitle="作品のすべての企画・会場から、新しい順に"
          reviews={reviews}
          page={page}
          totalPages={totalPages}
          basePath={getTitleReviewsPath(title.slug)}
          empty={
            <ReviewsEmptyCard
              title="この作品の口コミはまだありません"
              note="行った会場のページから、最初の口コミを書けます。"
              href={reviewPickerPathFor(title.name)}
            />
          }
        />
      </article>
    </Layout>
  );
}
