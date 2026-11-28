'use client';

/**
 * 口コミの「…」と通報 (one-more-time #168・#172)。スマホは下から出る板、PC は中央のモーダル (管理アプリの
 * 差し戻しの理由 Figma 15 と同じ形)。口コミは 8 つ、投稿者のプロフィール画像は 5 つの理由から 1 つ選んで送る
 * (画像は公開中の時だけ、Figma ⑧ `217:354`)。自由記述は無い。
 *
 * - ログインしていなくても通報できる (送り先の Server Action が端末の cookie で人をまとめる)
 * - 本人の口コミには出さない。閲覧者の状態を読み終えるまでは出さない (`useCanReport`)
 * - 送ったら「受け付けました」に変える。同じ人が何度送っても通報は 1 件にまとまる
 */

import { MoreHorizontalIcon } from 'lucide-react';
import { useState } from 'react';

import { reportProfileImage, reportReview } from '@/actions/review-report';
import { Avatar } from '@/components/molecules/profile/Avatar';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { AvatarView } from '@revolution/reviews/avatar/view';
import {
  PROFILE_IMAGE_REPORT_REASON_LABELS,
  REPORT_REASON_LABELS,
} from '@revolution/reviews/labels';
import {
  PROFILE_IMAGE_REPORT_REASONS,
  REVIEW_REPORT_REASONS,
} from '@revolution/schemas/review-constants';

import { useCanReport } from './HelpfulButton';

type Step = 'choose' | 'sending' | 'done';
type Target = 'review' | 'image';

/** 通報の対象ごとの文と理由 (口コミは 8 つ、プロフィール画像は 5 つ。Figma ⑧ `217:387`) */
const TARGETS = {
  review: {
    menu: '口コミを通報する',
    title: 'この口コミを通報する',
    reasons: REVIEW_REPORT_REASONS.map(code => ({ code, label: REPORT_REASON_LABELS[code] })),
    done: 'ご協力ありがとうございます。運営が内容を確かめ、投稿ガイドラインに沿っていなければ非公開にします。',
    send: reportReview,
  },
  image: {
    menu: 'プロフィール画像を通報する',
    title: 'このプロフィール画像を通報する',
    reasons: PROFILE_IMAGE_REPORT_REASONS.map(code => ({
      code,
      label: PROFILE_IMAGE_REPORT_REASON_LABELS[code],
    })),
    done: 'ご協力ありがとうございます。運営が内容を確かめ、投稿ガイドラインに沿っていなければ、この画像の表示をやめます。',
    send: reportProfileImage,
  },
} as const;

/**
 * @param authorAvatar 投稿者の公開中のプロフィール画像。ある時だけ「プロフィール画像を通報する」を出す (#172)
 */
export function ReportReviewMenu({
  reviewId,
  authorName,
  authorAvatar = null,
}: {
  reviewId: number;
  authorName: string;
  authorAvatar?: AvatarView | null;
}) {
  const canReport = useCanReport(reviewId);
  const [open, setOpen] = useState<Target | null>(null);

  if (!canReport) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`${authorName}さんの口コミのメニュー`}
          className="grid size-8 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-muted"
        >
          <MoreHorizontalIcon aria-hidden="true" className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-max">
          <DropdownMenuItem onClick={() => setOpen('review')}>
            {TARGETS.review.menu}
          </DropdownMenuItem>
          {authorAvatar && (
            <DropdownMenuItem onClick={() => setOpen('image')}>
              {TARGETS.image.menu}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* 対象ごとに別の部品にする (送っている間に別の対象を開いても、結果は送った方の画面に残る) */}
      <ReportDialog
        target="review"
        reviewId={reviewId}
        open={open === 'review'}
        onOpenChange={next => setOpen(next ? 'review' : null)}
      />
      {authorAvatar && (
        <ReportDialog
          target="image"
          reviewId={reviewId}
          open={open === 'image'}
          onOpenChange={next => setOpen(next ? 'image' : null)}
          subject={
            <div className="mt-3 flex items-center gap-2.5">
              <Avatar name={authorName} view={authorAvatar} size={40} />
              <span className="text-[13px] text-ink-body">{authorName} さんの画像</span>
            </div>
          }
        />
      )}
    </>
  );
}

/**
 * 1 つの対象の通報の画面。受け付けた後に開き直したら、受け付けた知らせのまま見せる (同じ人の通報はまとめられる)
 */
function ReportDialog({
  target,
  reviewId,
  open,
  onOpenChange,
  subject,
}: {
  target: Target;
  reviewId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 何を通報するか (画像なら投稿者の画像と名前) */
  subject?: React.ReactNode;
}) {
  const copy = TARGETS[target];
  const [reason, setReason] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('choose');
  const [error, setError] = useState<string | null>(null);

  // 閉じる時に選び直せる形へ戻す (受け付けた後と、送っている途中は、そのままにして結果を残す)
  function handleOpenChange(next: boolean) {
    if (!next) {
      setError(null);
      if (step === 'choose') setReason(null);
    }
    onOpenChange(next);
  }

  async function submit() {
    if (!reason) return;
    setStep('sending');
    setError(null);
    try {
      const result = await copy.send(reviewId, reason);
      if (result.ok) {
        setStep('done');
      } else {
        setStep('choose');
        setError(result.error);
      }
    } catch {
      setStep('choose');
      setError('送れませんでした。通信を確かめて、もう一度お試しください');
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        data-testid="report-dialog"
        className="top-auto bottom-0 left-0 max-w-none translate-x-0 translate-y-0 gap-0 rounded-b-none bg-white px-4 pt-5 pb-6 sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:px-6"
      >
        {step === 'done' ? (
          <div className="flex flex-col gap-2 pr-6">
            <DialogTitle className="text-[15px] font-bold text-ink-strong">
              受け付けました
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed text-ink-body">
              {copy.done}
            </DialogDescription>
          </div>
        ) : (
          <>
            <DialogTitle className="pr-6 text-[15px] font-bold text-ink-strong">
              {copy.title}
            </DialogTitle>
            {subject}
            <DialogDescription className="mt-2 text-xs text-ink-muted">
              当てはまる理由を 1 つ選んでください
            </DialogDescription>
            <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="通報の理由">
              {copy.reasons.map(({ code, label }) => (
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={reason === code}
                  onClick={() => setReason(code)}
                  className={`rounded-full border px-3.5 py-2 text-[13px] transition-colors ${
                    reason === code
                      ? 'border-primary-strong bg-primary-50 font-bold text-primary-strong'
                      : 'border-(--line-strong) bg-white text-ink-body'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {error && (
              <p role="alert" className="mt-3 text-xs text-status-cancelled">
                {error}
              </p>
            )}
            <button
              type="button"
              disabled={!reason || step === 'sending'}
              onClick={submit}
              className="mt-5 w-full rounded-xl bg-primary-strong py-3 text-sm font-bold text-white hover:bg-primary-strong-hover disabled:opacity-45"
            >
              {step === 'sending' ? '送っています…' : '通報する'}
            </button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
