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
import { useRef, useState } from 'react';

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
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target>('review');
  const [reason, setReason] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('choose');
  // 受け付けた対象 (開き直したら、受け付けた知らせのまま見せる。同じ人の通報はまとめられる)
  const [doneTargets, setDoneTargets] = useState<Target[]>([]);
  const [error, setError] = useState<string | null>(null);
  // 今、画面に出している対象。送っている間に閉じて別の対象を開いた時に、前の結果を当てないため
  const shownTarget = useRef<Target>('review');

  if (!canReport) return null;
  const copy = TARGETS[target];

  function openDialog(next: Target) {
    shownTarget.current = next;
    setTarget(next);
    setReason(null);
    setStep(doneTargets.includes(next) ? 'done' : 'choose');
    setError(null);
    setOpen(true);
  }

  async function submit() {
    if (!reason) return;
    const sent = target;
    setStep('sending');
    setError(null);
    let failure: string | null = null;
    try {
      const result = await copy.send(reviewId, reason);
      if (result.ok) setDoneTargets(done => [...done, sent]);
      else failure = result.error;
    } catch {
      failure = '送れませんでした。通信を確かめて、もう一度お試しください';
    }
    // 送っている間に別の対象の画面に替わっていたら、結果は出さない (受け付けた事は開き直した時に出る)
    if (shownTarget.current !== sent) return;
    setStep(failure ? 'choose' : 'done');
    setError(failure);
  }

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
          <DropdownMenuItem onClick={() => openDialog('review')}>
            {TARGETS.review.menu}
          </DropdownMenuItem>
          {authorAvatar && (
            <DropdownMenuItem onClick={() => openDialog('image')}>
              {TARGETS.image.menu}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={open} onOpenChange={setOpen}>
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
              {target === 'image' && authorAvatar && (
                <div className="mt-3 flex items-center gap-2.5">
                  <Avatar name={authorName} view={authorAvatar} size={40} />
                  <span className="text-[13px] text-ink-body">{authorName} さんの画像</span>
                </div>
              )}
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
    </>
  );
}
