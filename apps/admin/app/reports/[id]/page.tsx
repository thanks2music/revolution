import { notFound, redirect } from 'next/navigation';

import { getReviewForModeration } from '@revolution/reviews/moderation';
import { getReviewPhotoStorage } from '@revolution/reviews/photos/storage';
import { sortReasonCounts } from '@revolution/reviews/reports';
import {
  REVIEW_REPORT_REASONS,
  type ReviewReportReason,
} from '@revolution/schemas/review-constants';

import { ReportDetail } from '@/components/report/ReportDetail';
import { ReportPageShell } from '@/components/report/ReportPageShell';
import { getAdminSession } from '@/lib/auth/admin';
import { agoLabel } from '@/lib/moderation/format';
import { loadQueues } from '@/lib/moderation/queues';

export const dynamic = 'force-dynamic';

/**
 * 通報された口コミの処理 (Figma 16 / 16-PC `88:438`)。スマホは 1 画面、PC は左に通報の一覧。
 * 写真は保管側の短時間だけ有効な URL で出す (非公開の写真も BOSS には見える)
 */
export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const reviewId = Number(id);
  if (!Number.isSafeInteger(reviewId) || reviewId <= 0) notFound();

  const session = await getAdminSession();
  if (!session) redirect('/forbidden');
  const [queues, detail] = await Promise.all([
    loadQueues(session.supabase),
    getReviewForModeration(session.supabase, getReviewPhotoStorage(), reviewId),
  ]);
  if (detail.kind === 'forbidden') redirect('/forbidden');
  if (detail.kind === 'not_found') notFound();

  const { review, event, occurrence, authorName, photos, openReports } = detail.review;
  const counts: Partial<Record<ReviewReportReason, number>> = {};
  for (const report of openReports)
    counts[report.reasonCode] = (counts[report.reasonCode] ?? 0) + 1;

  return (
    <ReportPageShell
      email={session.email}
      queues={queues}
      selected={{ kind: 'review', id: reviewId }}
      emptyText={openReports.length === 0 ? 'この口コミに未処理の通報はありません。' : null}
    >
      {/* 読み直した時 (写真・状態・通報が変わった) に、印と知らせを作り直す */}
      <ReportDetail
        key={`${review.id}:${review.submitted_at}:${review.status}:${photos.map(photo => photo.id).join(',')}:${openReports.map(report => report.id).join(',')}`}
        review={{
          id: review.id,
          status: review.status,
          rating: review.rating,
          body: review.body,
          visitedOn: review.visited_on,
          attendance: review.attendance,
          foodCostBand: review.food_cost_band,
          goodsCostBand: review.goods_cost_band,
          hasSpoiler: review.has_spoiler,
          submittedAt: review.submitted_at,
        }}
        title={[event.name, occurrence.venue_name].filter(Boolean).join(' ')}
        authorName={authorName}
        photos={photos}
        reportIds={openReports.map(report => report.id)}
        reasons={sortReasonCounts(counts, REVIEW_REPORT_REASONS)}
        firstReportedLabel={openReports[0] ? agoLabel(openReports[0].createdAt) : null}
      />
    </ReportPageShell>
  );
}
