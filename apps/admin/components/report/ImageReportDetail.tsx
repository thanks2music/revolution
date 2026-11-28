'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import type { ProfileImageReportReason } from '@revolution/schemas/review-constants';

import { handleImageReportsAction, type ImageReportActionResult } from '@/actions/reports';
import { imageReportReasonsLabel } from '@/lib/moderation/format';

import { Banner } from './ReportDetail';

/**
 * 通報されたプロフィール画像の処理 (one-more-time #172、Figma ⑧ `217:432`・`217:484`)。
 * 今の画像で判断する (通報の後に本人が替えていれば、替えた後の画像)。外すと本人は頭文字に戻り、以後は画像を
 * 設定できない。今は公開中の画像が無い時も、問題なしで閉じるか、外して以後の設定を止めるかを選べる
 */
export function ImageReportDetail({
  profileId,
  name,
  imageUrl,
  seenKey,
  removed,
  reportIds,
  reasons,
  firstReportedLabel,
}: {
  profileId: string;
  name: string;
  /** 今の画像 (保管側の短時間だけ有効な URL)。公開中の画像が無ければ null */
  imageUrl: string | null;
  /** 画面に出した画像のキー (処理の時に渡し、見た後に替わっていたら書かない) */
  seenKey: string | null;
  /** 既に BOSS が外した会員 (外した後に届いた通報) */
  removed: boolean;
  reportIds: number[];
  reasons: { code: ProfileImageReportReason; count: number }[];
  firstReportedLabel: string | null;
}) {
  const router = useRouter();
  const [superseded, setSuperseded] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const locked = pending || superseded;

  const handle = (result: ImageReportActionResult) => {
    if (result.kind === 'forbidden') router.replace('/forbidden');
    else if (result.kind === 'error') setSaveFailed(true);
    else setSuperseded(true);
  };

  const send = (outcome: 'remove' | 'dismiss') => {
    setSaveFailed(false);
    // 書けた時はサーバーが通報の一覧へ redirect するので、戻ってくるのは書けなかった時だけ
    startTransition(async () => {
      handle(await handleImageReportsAction({ profileId, name, reportIds, outcome, seenKey }));
    });
  };

  return (
    <article className="relative bg-surface lg:self-start lg:overflow-hidden lg:rounded-2xl lg:border lg:border-line">
      {superseded && (
        <Banner tone="danger" title="この通報は状態が変わりました">
          開いている間に、本人が画像を替えたか外したか、ほかの画面でこの通報が処理されました。一覧に戻って読み直してください。
          <Link
            href="/reports"
            className="mt-3 block w-fit rounded-xl border border-danger-ink bg-surface px-3 py-2 text-xs font-bold text-danger-ink"
          >
            ‹ 一覧に戻る
          </Link>
        </Banner>
      )}

      <section
        className="flex flex-col gap-3 px-4 pt-5 pb-6 lg:px-6"
        aria-label="プロフィール画像の通報"
      >
        <p className="flex items-center gap-1.5">
          <span className="rounded bg-danger-surface px-1.5 py-0.5 text-[11px] font-bold text-danger">
            画像の通報 {reportIds.length} 件
          </span>
          <span className="text-[11px] text-ink-muted">
            {removed ? '外した後' : imageUrl ? '公開中' : '今は画像なし'}
            {firstReportedLabel && ` ・ 最初の通報 ${firstReportedLabel}`}
          </span>
        </p>
        <h1 className="text-[13px] font-bold text-ink-strong">{name} さんのプロフィール画像</h1>
        <div className="flex items-center gap-3 rounded-xl bg-surface-subtle px-3 py-2.5">
          {imageUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- 保管側の短時間の URL を出すだけ (画像の変換は通さない) */}
              <img
                src={imageUrl}
                alt={`${name} さんの今のプロフィール画像`}
                width={72}
                height={72}
                className="size-18 shrink-0 rounded-full object-cover"
              />
              <p className="text-xs text-ink-body">
                今の画像 (通報の後に本人が替えていれば、替えた後の画像)
              </p>
            </>
          ) : (
            <p className="text-xs text-ink-body">
              {removed
                ? 'この会員の画像は外してあります。問題なしで閉じてください。'
                : '今は公開中の画像がありません。問題なしで閉じるか、外して以後の設定を止めるかを選べます。'}
            </p>
          )}
        </div>
        <p className="text-[11px] text-ink-body">通報の理由: {imageReportReasonsLabel(reasons)}</p>
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            disabled={locked}
            onClick={() => send('dismiss')}
            className="rounded-xl border border-line-strong bg-surface px-6 py-3 font-display text-[13px] font-bold text-ink-body disabled:opacity-45"
          >
            問題なしにする
          </button>
          {!removed && (
            <button
              type="button"
              disabled={locked}
              onClick={() => send('remove')}
              className="rounded-xl bg-danger px-6 py-3 font-display text-[13px] font-bold text-white disabled:opacity-45"
            >
              {imageUrl ? '画像を外す' : '外して設定も止める'}
            </button>
          )}
        </div>
        <p className="text-[11px] text-ink-muted">
          画像を外すと、配信側から消え、本人は頭文字に戻ります。本人のマイページにお知らせが出て、以後は画像を設定できません。
        </p>
      </section>

      {saveFailed && (
        <div
          role="alert"
          className="fixed inset-x-4 bottom-8 z-30 mx-auto flex max-w-md items-center gap-2 rounded-xl bg-danger-ink px-4 py-3 text-sm font-bold text-white shadow-lg"
        >
          <span aria-hidden>!</span>
          保存できませんでした。もう一度お試しください。
        </div>
      )}
    </article>
  );
}
