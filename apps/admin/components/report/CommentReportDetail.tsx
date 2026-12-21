'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import type { CommentReport, CommentReportOutcome } from '@revolution/reviews/comment-reports';
import { WITHDRAWN_AUTHOR_NAME } from '@revolution/reviews/labels';
import { EVENT_COMMENTS_ANCHOR } from '@revolution/schemas/event-comment';

import { handleCommentReportsAction, type CommentReportActionResult } from '@/actions/reports';
import { commentReportBadge, commentReportReasonsLabel } from '@/lib/moderation/format';

import { Banner, SaveFailedToast } from './parts';

/**
 * 通報された企画のコメントの処理 (Figma ⑪ `373:1592`)。
 * - 公開中のコメントは「問題なしにする」「非表示にする」、会員 3 人の通報で自動で非表示になったコメントは「公開に戻す」
 *   「非表示のままにする」
 * - 通報を受けている間も本人は直せるので、通報の時の本文で判断する。直されていれば今の本文も並べる (2026-12-14 BOSS 決定)
 * - 処理は画面で見た通報だけを閉じる。見た後に本人が直した・消した、状態が変わった時は書かない
 */
export function CommentReportDetail({
  report,
  siteUrl,
  firstReportedLabel,
  editedLabel,
}: {
  report: CommentReport;
  /** 公開サイトの URL (無ければ企画のページへのリンクを出さない) */
  siteUrl: string | null;
  firstReportedLabel: string | null;
  /** 本人が直した時の経過 (例「2時間前」)。直していなければ null */
  editedLabel: string | null;
}) {
  const router = useRouter();
  const [superseded, setSuperseded] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const locked = pending || superseded;

  const kind = report.isReply ? '返信' : 'コメント';
  const authorName = report.authorName ?? WITHDRAWN_AUTHOR_NAME;
  const reportCount = report.openReports.length;
  // 画面で見た最後の通報 (ここまでを閉じる)
  const lastReportId = Math.max(...report.openReports.map(r => r.id));

  // 通報の時の本文を、同じ本文ごとにまとめる (通報の間に本人が直すと、本文の違う通報が並ぶ)
  const snapshots: { body: string; count: number }[] = [];
  for (const r of report.openReports) {
    const last = snapshots.at(-1);
    if (last && last.body === r.bodyAtReport) last.count += 1;
    else snapshots.push({ body: r.bodyAtReport, count: 1 });
  }
  const changedAfterReport = snapshots.at(-1)?.body !== report.body;
  const eventHref =
    siteUrl && report.eventPath
      ? `${siteUrl.replace(/\/$/, '')}${report.eventPath}${report.hidden ? '' : `#${EVENT_COMMENTS_ANCHOR}`}`
      : null;

  const handle = (result: CommentReportActionResult) => {
    if (result.kind === 'forbidden') router.replace('/forbidden');
    else if (result.kind === 'error') setSaveFailed(true);
    else setSuperseded(true);
  };

  const send = (outcome: CommentReportOutcome) => {
    setSaveFailed(false);
    // 書けた時はサーバーが通報の一覧へ redirect するので、戻ってくるのは書けなかった時だけ
    startTransition(async () => {
      handle(
        await handleCommentReportsAction({
          commentId: report.commentId,
          name: authorName,
          lastReportId,
          outcome,
          seenEditedAt: report.editedAt,
        })
      );
    });
  };

  return (
    <article className="relative bg-surface lg:self-start lg:overflow-hidden lg:rounded-2xl lg:border lg:border-line">
      {superseded && (
        <Banner tone="danger" title="この通報は状態が変わりました">
          開いている間に、本人がコメントを直したか消したか、ほかの画面でこの通報が処理されました。一覧に戻って読み直してください。
          <Link
            href="/reports"
            className="mt-3 block w-fit rounded-xl border border-danger-ink bg-surface px-3 py-2 text-xs font-bold text-danger-ink"
          >
            ‹ 一覧に戻る
          </Link>
        </Banner>
      )}

      <section className="flex flex-col gap-3 px-4 pt-5 pb-6 lg:px-6" aria-label={`${kind}の通報`}>
        <p className="flex flex-wrap items-center gap-1.5">
          <span className="rounded bg-danger-surface px-1.5 py-0.5 text-[11px] font-bold text-danger">
            {commentReportBadge(report.hiddenReason, reportCount)}
          </span>
          <span className="text-[11px] text-ink-muted">
            {report.hidden ? '非表示中' : '公開中'}
            {firstReportedLabel && ` ・ 最初の通報 ${firstReportedLabel}`}
          </span>
        </p>
        <h1 className="text-[13px] font-bold text-ink-strong">
          {authorName} さんの{kind}
        </h1>

        {snapshots.map((snapshot, index) => (
          <div key={index} className="flex flex-col gap-1 rounded-xl bg-surface-subtle px-3 py-2.5">
            <p className="text-[11px] text-ink-body">
              通報の時の本文{snapshots.length > 1 && ` (通報 ${snapshot.count} 件)`}
            </p>
            <p className="text-[13px] break-words whitespace-pre-wrap text-ink-strong">
              {snapshot.body}
            </p>
          </div>
        ))}
        {changedAfterReport && (
          <div className="flex flex-col gap-1 rounded-xl bg-surface-subtle px-3 py-2.5">
            <p className="text-[11px] text-danger">
              今の本文 (通報の後に直しました{editedLabel && ` ・ ${editedLabel}`})
            </p>
            <p className="text-[13px] break-words whitespace-pre-wrap text-ink-strong">
              {report.body}
            </p>
          </div>
        )}

        {eventHref && (
          <a
            href={eventHref}
            target="_blank"
            rel="noopener noreferrer"
            className="w-fit text-xs font-bold text-primary"
          >
            {report.eventName} の{report.hidden ? '企画ページ' : 'コメント欄で見る'} ›
          </a>
        )}
        <p className="text-[11px] text-ink-body">
          通報の理由: {commentReportReasonsLabel(report.reasons)}
        </p>
        {report.hidden && report.visibleReplyCount > 0 && (
          <p className="text-[11px] text-ink-body">
            この{kind}への返信 {report.visibleReplyCount} 件は公開のまま
            (企画ページでは置き換えの表示の下に出ています)
          </p>
        )}

        <div className="flex gap-2.5">
          <button
            type="button"
            disabled={locked}
            onClick={() => send(report.hidden ? 'restore' : 'dismiss')}
            className="flex-1 rounded-xl border border-line-strong bg-surface px-4 py-3 font-display text-[13px] font-bold text-ink-body disabled:opacity-45"
          >
            {report.hidden ? '公開に戻す' : '問題なしにする'}
          </button>
          <button
            type="button"
            disabled={locked}
            onClick={() => send(report.hidden ? 'keep_hidden' : 'hide')}
            className="flex-1 rounded-xl border border-danger bg-danger px-4 py-3 font-display text-[13px] font-bold text-white disabled:opacity-45"
          >
            {report.hidden ? '非表示のままにする' : '非表示にする'}
          </button>
        </div>
        <p className="text-[11px] text-ink-muted">
          {report.hidden
            ? '公開に戻すと、2 分ほどで企画ページに出ます。本人には知らせません。閉じた通報は数えないので、また会員 3 人に通報されると、もう一度自動で非表示になります。'
            : 'コメントを非表示にすると、本人にだけ「このコメントは非表示になっています」と出ます (本人には知らせません)。返信のあるコメントは、置き換えの表示を残して返信を見せます。'}
        </p>
      </section>

      {saveFailed && <SaveFailedToast />}
    </article>
  );
}
