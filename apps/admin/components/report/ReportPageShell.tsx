import Link from 'next/link';

import type { CommentReportQueueItem } from '@revolution/reviews/comment-reports';
import type { ImageReportQueueItem, ReportQueueItem } from '@revolution/reviews/reports';

import { AdminBar } from '@/components/AdminBar';
import { QueueTabs } from '@/components/QueueTabs';
import { ReportList, type ReportSelection } from '@/components/ReportList';

/**
 * 通報の確認のページの外側 (口コミ `reports/[id]`、プロフィール画像 `reports/profiles/[profileId]`、企画のコメント
 * `reports/comments/[commentId]`)。
 * スマホは戻るの見出しと確認だけ、PC は左に通報の一覧。未処理の通報が無ければ `emptyText` と一覧へのリンク
 */
export function ReportPageShell({
  email,
  queues,
  selected,
  emptyText,
  children,
}: {
  email: string | null;
  queues: {
    reports: ReportQueueItem[];
    imageReports: ImageReportQueueItem[];
    commentReports: CommentReportQueueItem[];
    counts: { queue: number; reports: number };
  };
  selected: ReportSelection;
  /** 未処理の通報が無い時の文。ある時は null にして、確認の画面 (children) を出す */
  emptyText: string | null;
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="hidden lg:block">
        <AdminBar email={email} />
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
          <QueueTabs active="reports" counts={queues.counts} />
          <ReportList
            items={queues.reports}
            imageItems={queues.imageReports}
            commentItems={queues.commentReports}
            selected={selected}
          />
        </div>
        {emptyText !== null ? (
          <div className="bg-surface px-4 py-6 text-sm text-ink-body lg:self-start lg:rounded-2xl lg:border lg:border-line lg:px-6">
            {emptyText}
            <Link href="/reports" className="mt-3 block font-bold text-primary">
              ‹ 通報の一覧に戻る
            </Link>
          </div>
        ) : (
          children
        )}
      </main>
    </>
  );
}
