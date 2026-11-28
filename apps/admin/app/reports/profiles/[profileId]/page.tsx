import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';

import { getReviewPhotoStorage } from '@revolution/reviews/photos/storage';
import { getImageReport } from '@revolution/reviews/reports';

import { ImageReportDetail } from '@/components/report/ImageReportDetail';
import { ReportPageShell } from '@/components/report/ReportPageShell';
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
  const [queues, detail] = await Promise.all([
    loadQueues(session.supabase),
    getImageReport({ adminDb: session.supabase, storage: getReviewPhotoStorage() }, profileId),
  ]);
  if (detail.kind === 'forbidden') redirect('/forbidden');
  if (detail.kind === 'not_found') notFound();

  const { name, imageUrl, seenKey, removedAt, openReports, reasons } = detail.report;
  const reportIds = openReports.map(report => report.id);

  return (
    <ReportPageShell
      email={session.email}
      queues={queues}
      selected={{ kind: 'image', id: profileId }}
      emptyText={openReports.length === 0 ? 'この会員の画像に未処理の通報はありません。' : null}
    >
      <ImageReportDetail
        key={`${seenKey ?? ''}:${reportIds.join(',')}`}
        profileId={profileId}
        name={name}
        imageUrl={imageUrl}
        seenKey={seenKey}
        removed={removedAt !== null}
        reportIds={reportIds}
        reasons={reasons}
        firstReportedLabel={openReports[0] ? agoLabel(openReports[0].createdAt) : null}
      />
    </ReportPageShell>
  );
}
