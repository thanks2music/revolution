/**
 * エリアのページ `/areas/{都道府県のローマ字}` (仮、2026-11-29)。
 *
 * その都道府県の会場で開催中の開催を並べる。本実装 (これからの開催・会場ごとの絞り込み・sitemap・Figma) は
 * one-more-time の Issue で行う
 */
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { OngoingOccurrenceCard } from '@/components/molecules/OngoingOccurrenceCard';
import { SectionHeader } from '@/components/molecules/SectionHeader';
import Layout from '@/components/templates/Layout';
import { filterByPrefecture } from '@/lib/area/group';
import { fromAreaSlug } from '@/lib/area/prefectures';
import { listOngoingOccurrences } from '@/lib/home/queries';
import { generateContentMetadata } from '@/lib/metadata';
import type { PageProps } from '@/types/page-props';

export const revalidate = 120;

type AreaPageProps = PageProps<{ prefecture: string }>;

export async function generateMetadata(props: AreaPageProps): Promise<Metadata> {
  const prefecture = fromAreaSlug((await props.params).prefecture);
  if (!prefecture) return { title: 'エリアが見つかりません' };
  return {
    ...generateContentMetadata({
      title: `${prefecture}のイベント`,
      description: `${prefecture}で開催中のコラボカフェ・ポップアップなどのイベント。`,
      path: `/areas/${(await props.params).prefecture}`,
    }),
    // 仮のページなので検索に載せない
    robots: { index: false, follow: true },
  };
}

export default async function AreaPage(props: AreaPageProps) {
  const prefecture = fromAreaSlug((await props.params).prefecture);
  if (!prefecture) notFound();

  const occurrences = filterByPrefecture(await listOngoingOccurrences(), prefecture);

  return (
    <Layout>
      <section className="w-main mx-auto py-section-sp md:py-section-pc">
        <nav aria-label="パンくず" className="mb-6 text-sm text-ink-muted">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href="/" className="hover:underline">
                ホーム
              </Link>
            </li>
            <li aria-hidden="true">›</li>
            <li>
              <Link href="/areas" className="hover:underline">
                エリア
              </Link>
            </li>
            <li aria-hidden="true">›</li>
            <li aria-current="page">{prefecture}</li>
          </ol>
        </nav>
        <SectionHeader
          level="h1"
          title={`${prefecture}のイベント`}
          subtitle={`開催中 ${occurrences.length} 件`}
        />
        {occurrences.length === 0 ? (
          <p className="text-sm text-ink-muted">{prefecture}でいま開催中のイベントはありません。</p>
        ) : (
          <ul className="flex flex-wrap gap-3">
            {occurrences.map(occurrence => (
              <li key={occurrence.id}>
                <OngoingOccurrenceCard occurrence={occurrence} rating={occurrence.rating} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </Layout>
  );
}
