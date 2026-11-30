'use client';

import { useState, useTransition } from 'react';

import { signOut } from '@/actions/auth';

/**
 * ログアウトして、指定した所へフルナビゲーションする。
 *
 * フルナビゲーションにするのは、セッションの cookie を消したことを middleware と AuthNavProvider に
 * 確実に渡すため (Provider がツリーごと作り直され、ログイン状態を取り直す)。
 *
 * @param destination 行き先。省略すると今のページを読み直す (会員だけのページなら middleware が
 *   `/login` へ送る)。
 */
export function useSignOut(destination?: string) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = () => {
    setError(null);
    startTransition(async () => {
      // 通信の失敗では Server Action が throw する。その時も、押した人に失敗を見せる
      const result = await signOut().catch(() => null);
      if (!result?.ok) {
        setError(result?.error ?? 'ログアウトに失敗しました');
        return;
      }
      if (destination) window.location.assign(destination);
      else window.location.reload();
    });
  };

  /** ボタンの文字 (押した後は「ログアウト中…」) */
  const label = isPending ? 'ログアウト中…' : 'ログアウト';

  /** 失敗の表示を消す (メニューを閉じた時など。開き直した時に古い失敗を残さない) */
  const reset = () => setError(null);

  return { run, isPending, error, label, reset };
}
