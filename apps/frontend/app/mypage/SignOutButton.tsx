'use client';

/**
 * マイページのログアウトボタン (Crescendolls 会員機能 / M2)。
 *
 * ログアウトした後は /login へ。ヘッダーのメニューのログアウトと同じ処理 (`useSignOut`) を使う。
 */

import { useSignOut } from '@/lib/auth/use-sign-out';

export function SignOutButton() {
  const { run, isPending, error, label } = useSignOut('/login');

  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        onClick={run}
        disabled={isPending}
        className="min-h-11 border border-(--line-strong) bg-bg-elevated px-6 py-3 font-display tracking-wide text-ink-strong transition-colors hover:border-primary-500 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:opacity-60"
      >
        {label}
      </button>
      {error && (
        <p role="alert" className="text-sm text-status-cancelled">
          {error}
        </p>
      )}
    </div>
  );
}
