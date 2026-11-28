/**
 * 口コミの一覧 (新着) `/reviews` (Figma ⑨ R1、one-more-time #173)。#1 の「新着の口コミ」の「すべて見る」の行き先。
 * 公開中の口コミを、新しい順に 20 件ずつ並べる。`?page=` を読むので、毎回サーバーで組み立てる。
 */
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ReviewExcerptList } from '@/components/molecules/reviews/ReviewExcerptList';
import { ReviewsEmptyCard } from '@/components/molecules/reviews/ReviewsEmptyCard';
import Layout from '@/components/templates/Layout';
import { generateContentMetadata } from '@/lib/metadata';
import { listReviewExcerpts, REVIEW_LIST_PAGE_SIZE } from '@/lib/reviews/excerpts';
import { parsePageParam, REVIEW_PICKER_PATH, REVIEWS_PATH, withPage } from '@/lib/reviews/paths';
import type { PageProps } from '@/types/page-props';

type ReviewsPageProps = PageProps<Record<string, never>>;

export async function generateMetadata(props: ReviewsPageProps): Promise<Metadata> {
  const page = parsePageParam((await props.searchParams)?.page) ?? 1;
  // 2 ページ目以降は、そのページ自身を正準にする (1 ページ目に寄せると、後のページの口コミが拾われない)
  return generateContentMetadata({
    title: page > 1 ? `新着の口コミ (${page} ページ目)` : '新着の口コミ',
    description:
      'コラボカフェ・ポップアップストア・展示会に行った人の口コミを、新しい順にまとめています。',
    path: withPage(REVIEWS_PATH, page),
  });
}

export default async function ReviewsPage(props: ReviewsPageProps) {
  const page = parsePageParam((await props.searchParams)?.page);
  if (page === null) notFound();

  const { reviews, total } = await listReviewExcerpts({
    limit: REVIEW_LIST_PAGE_SIZE,
    offset: (page - 1) * REVIEW_LIST_PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil(total / REVIEW_LIST_PAGE_SIZE));
  // 最後のページより先は無い (0 件の時の 1 ページ目は「まだ口コミはありません」を出す)
  if (page > totalPages) notFound();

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
              <span aria-current="page">新着の口コミ</span>
            </li>
          </ol>
        </nav>

        <ReviewExcerptList
          heading="新着の口コミ"
          countLabel={`公開中 ${total}件`}
          subtitle="行った人の声を、新しい順に。開催の名前から、その開催のページへ"
          reviews={reviews}
          page={page}
          totalPages={totalPages}
          basePath={REVIEWS_PATH}
          empty={
            <ReviewsEmptyCard
              title="まだ口コミはありません"
              note="行った開催のページから、最初の口コミを書けます。"
              href={REVIEW_PICKER_PATH}
            />
          }
        />
      </article>
    </Layout>
  );
}
