import { notFound, redirect } from 'next/navigation';

import { getCommentReport } from '@revolution/reviews/comment-reports';

import { CommentReportDetail } from '@/components/report/CommentReportDetail';
import { ReportPageShell } from '@/components/report/ReportPageShell';
import { getAdminSession } from '@/lib/auth/admin';
import { env } from '@/lib/env';
import { agoLabel } from '@/lib/moderation/format';
import { loadQueues } from '@/lib/moderation/queues';

export const dynamic = 'force-dynamic';

/**
 * 通報された企画のコメントの処理 (Figma ⑪ `373:1592`)。スマホは 1 画面、PC は左に通報の一覧。
 * 本人が消したコメントは処理しない (一覧にも出ない)
 */
export default async function CommentReportPage({
  params,
}: {
  params: Promise<{ commentId: string }>;
}) {
  const { commentId: raw } = await params;
  const commentId = Number(raw);
  if (!Number.isSafeInteger(commentId) || commentId <= 0) notFound();

  const session = await getAdminSession();
  if (!session) redirect('/forbidden');
  const [queues, detail] = await Promise.all([
    loadQueues(session.supabase),
    getCommentReport(session.supabase, commentId),
  ]);
  if (detail.kind === 'forbidden') redirect('/forbidden');
  if (detail.kind === 'not_found') notFound();

  const { report } = detail;
  const emptyText = report.deletedAt
    ? 'このコメントは本人が消しました。処理は要りません。'
    : report.openReports.length === 0
      ? 'このコメントに未処理の通報はありません。'
      : null;

  return (
    <ReportPageShell
      email={session.email}
      queues={queues}
      selected={{ kind: 'comment', id: commentId }}
      emptyText={emptyText}
    >
      {/* 読み直した時 (本文・状態・通報が変わった) に、知らせを作り直す */}
      <CommentReportDetail
        key={`${report.editedAt ?? ''}:${report.hidden}:${report.openReports.map(r => r.id).join(',')}`}
        report={report}
        siteUrl={env.NEXT_PUBLIC_SITE_URL ?? null}
        firstReportedLabel={
          report.openReports[0] ? agoLabel(report.openReports[0].createdAt) : null
        }
        editedLabel={report.editedAt ? agoLabel(report.editedAt) : null}
      />
    </ReportPageShell>
  );
}
