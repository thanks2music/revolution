import 'server-only';

import { redirect } from 'next/navigation';

import type { SupabaseClient } from '@supabase/supabase-js';

import { listReviewQueue } from '@revolution/reviews/moderation';
import { listCommentReportQueue } from '@revolution/reviews/comment-reports';
import { listImageReportQueue, listReportQueue } from '@revolution/reviews/reports';

/**
 * 一覧の 2 つのタブ (確認待ちと通報。通報は口コミ・プロフィール画像・企画のコメント) の中身と件数。どのページもタブに両方の件数を出すので、両方を読む。
 * admin でなければ /forbidden へ送る
 */
export async function loadQueues(adminDb: SupabaseClient) {
  const [queue, reports, imageReports, commentReports] = await Promise.all([
    listReviewQueue(adminDb),
    listReportQueue(adminDb),
    listImageReportQueue(adminDb),
    listCommentReportQueue(adminDb),
  ]);
  if (
    queue.kind === 'forbidden' ||
    reports.kind === 'forbidden' ||
    imageReports.kind === 'forbidden' ||
    commentReports.kind === 'forbidden'
  )
    redirect('/forbidden');
  return {
    queue: queue.items,
    reports: reports.items,
    imageReports: imageReports.items,
    commentReports: commentReports.items,
    counts: {
      queue: queue.items.length,
      // 通報のタブは、口コミ・プロフィール画像 (#172)・企画のコメントの通報を合わせて数える
      reports: reports.items.length + imageReports.items.length + commentReports.items.length,
    },
  };
}
