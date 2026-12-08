'use client';

/**
 * 通報の理由を選んで送る画面 (口コミ・プロフィール画像・企画のコメントで共通)。スマホは下から出る板、
 * PC は中央のモーダル (Figma ⑧ `217:387`、コメントは `332:1663`)。自由記述は無い。
 * 受け付けた後に開き直したら、受け付けた知らせのまま見せる (同じ人の通報はまとめられる)
 */

import type { ReactNode } from 'react';
import { useState } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

type Step = 'choose' | 'sending' | 'done';

export function ReportReasonDialog({
  title,
  reasons,
  done,
  send,
  open,
  onOpenChange,
  subject,
}: {
  title: string;
  reasons: ReadonlyArray<{ code: string; label: string }>;
  /** 受け付けた後の文 */
  done: string;
  send: (reasonCode: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 何を通報するか (画像なら投稿者の画像と名前) */
  subject?: ReactNode;
}) {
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
      const result = await send(reason);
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
              {done}
            </DialogDescription>
          </div>
        ) : (
          <>
            <DialogTitle className="pr-6 text-[15px] font-bold text-ink-strong">
              {title}
            </DialogTitle>
            {subject}
            <DialogDescription className="mt-2 text-xs text-ink-muted">
              当てはまる理由を 1 つ選んでください
            </DialogDescription>
            <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="通報の理由">
              {reasons.map(({ code, label }) => (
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
