import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';

import { getReviewPhotoStorage } from '@revolution/reviews/photos/storage';
import { getImageReport, sortReasonCounts } from '@revolution/reviews/reports';
import {
  PROFILE_IMAGE_REPORT_REASONS,
  type ProfileImageReportReason,
} from '@revolution/schemas/review-constants';

import { AdminBar } from '@/components/AdminBar';
import { QueueTabs } from '@/components/QueueTabs';
import { ReportList } from '@/components/ReportList';
import { ImageReportDetail } from '@/components/report/ImageReportDetail';
import { getAdminSession } from '@/lib/auth/admin';
import { agoLabel } from '@/lib/moderation/format';
import { loadQueues } from '@/lib/moderation/queues';

export const dynamic = 'force-dynamic';

/**
 * 通報されたプロフィール画像の処理 (one-more-time #172、Figma ⑧ `217:432`)。スマホは 1 画面、PC は左に
 * 通報の一覧。画像は保管側の短時間だけ有効な URL で出す
 */
export default async function ImageReportPage({
  params,
}: {
  params: Promise<{ profileId: string }>;
}) {
  const { profileId } = await params;
  if (!z.uuid().safeParse(profileId).success) notFound();

  const session = await getAdminSession();
  if (!session) redirect('/forbidden');
  const [{ reports, imageReports, counts: tabCounts }, detail] = await Promise.all([
    loadQueues(session.supabase),
    getImageReport({ adminDb: session.supabase, storage: getReviewPhotoStorage() }, profileId),
  ]);
  if (detail.kind === 'forbidden') redirect('/forbidden');
  if (detail.kind === 'not_found') notFound();

  const { name, imageUrl, seenKey, removedAt, openReports } = detail.report;
  const counts: Partial<Record<ProfileImageReportReason, number>> = {};
  for (const report of openReports)
    counts[report.reasonCode] = (counts[report.reasonCode] ?? 0) + 1;

  return (
    <>
      <div className="hidden lg:block">
        <AdminBar email={session.email} />
      </div>
      <header className="flex items-center bg-bar px-4 py-3.5 lg:hidden">
        <Link href="/reports" className="flex items-center gap-2 text-white">
          <span aria-hidden className="text-base font-bold">
            ←
          </span>
          <span className="font-display text-[15px] font-bold">通報の確認</span>
        </Link>
      </header>
      <main className="mx-auto max-w-6xl lg:grid lg:grid-cols-[minmax(320px,420px)_1fr] lg:gap-6 lg:p-6">
        <div className="hidden bg-surface lg:block lg:self-start lg:rounded-2xl lg:border lg:border-line">
          <QueueTabs active="reports" counts={tabCounts} />
          <ReportList
            items={reports}
            imageItems={imageReports}
            selected={{ kind: 'image', id: profileId }}
          />
        </div>
        {openReports.length === 0 ? (
          <div className="bg-surface px-4 py-6 text-sm text-ink-body lg:self-start lg:rounded-2xl lg:border lg:border-line lg:px-6">
            この会員の画像に未処理の通報はありません。
            <Link href="/reports" className="mt-3 block font-bold text-primary">
              ‹ 通報の一覧に戻る
            </Link>
          </div>
        ) : (
          <ImageReportDetail
            key={`${seenKey ?? ''}:${openReports.map(report => report.id).join(',')}`}
            profileId={profileId}
            name={name}
            imageUrl={imageUrl}
            seenKey={seenKey}
            removed={removedAt !== null}
            reportIds={openReports.map(report => report.id)}
            reasons={sortReasonCounts(counts, PROFILE_IMAGE_REPORT_REASONS)}
            firstReportedLabel={openReports[0] ? agoLabel(openReports[0].createdAt) : null}
          />
        )}
      </main>
    </>
  );
}
