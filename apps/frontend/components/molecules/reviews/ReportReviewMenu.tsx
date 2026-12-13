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
import { ReportReasonDialog } from './ReportReasonDialog';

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
      <ReportReasonDialog
        title={TARGETS.review.title}
        reasons={TARGETS.review.reasons}
        done={TARGETS.review.done}
        send={reason => TARGETS.review.send(reviewId, reason)}
        open={open === 'review'}
        onOpenChange={next => setOpen(next ? 'review' : null)}
      />
      {authorAvatar && (
        <ReportReasonDialog
          title={TARGETS.image.title}
          reasons={TARGETS.image.reasons}
          done={TARGETS.image.done}
          send={reason => TARGETS.image.send(reviewId, reason)}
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
