/**
 * エリアの一覧 `/areas` (仮、2026-11-29)。
 *
 * 開催中の開催を、会場の都道府県で数えて並べる。記事の `prefectures` ではなく会場から数えるのは、
 * 記事と開催が紐付いていないため。本実装 (これからの開催・絞り込み・sitemap・Figma) は one-more-time の Issue で行う
 */
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/molecules/EmptyState';
import { SectionHeader } from '@/components/molecules/SectionHeader';
import Layout from '@/components/templates/Layout';
import { countByPrefecture } from '@/lib/area/group';
import { getAreaUrl } from '@/lib/area/prefectures';
import { listOngoingOccurrences } from '@/lib/home/queries';
import { areaMetadata } from '@/lib/area/metadata';

export const revalidate = 120;

export const metadata: Metadata = areaMetadata({
  title: 'エリアから探す',
  description: '開催中のコラボイベントを、都道府県ごとに探せます。',
  path: '/areas',
});

export default async function AreasPage() {
  const counts = countByPrefecture(await listOngoingOccurrences());

  return (
    <Layout>
      <section className="w-main mx-auto py-section-sp md:py-section-pc">
        <SectionHeader
          level="h1"
          title="エリアから探す"
          subtitle="開催中のイベントがある都道府県"
        />
        {counts.length === 0 ? (
          <EmptyState message="いま開催中のイベントはありません。" />
        ) : (
          <ul className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-3">
            {counts.map(({ prefecture, count }) => (
              <li key={prefecture}>
                <Link
                  href={getAreaUrl(prefecture)!}
                  className="flex h-full flex-col gap-1 rounded-2xl border border-(--line-soft) bg-bg-elevated p-3 transition-colors hover:border-primary-300"
                >
                  <span className="font-display font-bold text-ink-strong">{prefecture}</span>
                  <span className="text-xs text-ink-muted">
                    開催中 <span className="font-numeric tabular-nums">{count}</span> 件
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Layout>
  );
}
