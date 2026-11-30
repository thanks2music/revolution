'use client';

/**
 * 会員導線の認証状態プロバイダ (Crescendolls 会員機能 / Vercel 監査 fix)
 *
 * 背景 (Vercel React/Next.js ベストプラクティス監査 / client-swr-dedup, MEDIUM-HIGH):
 * - これまで `AuthNav` (header / mobile / footer の 3 インスタンス) が各々マウント時に
 *   `getAuthNav()` Server Action を呼んでいた。1 ページ表示で同一の認証状態を **3 回**
 *   Server Action 往復していた。
 * - 本 Provider を Layout (Server Component) が Header / children / Footer の外側で 1 つだけ
 *   マウントし、`getAuthNav()` を **1 回だけ** 呼んで状態を Context で配る。
 *   全インスタンスは自前 fetch をやめ Context を購読するため、往復は 3 → 1。
 * - Layout はページごとに描くので、ページを移ると Provider も作り直される。その時は、最後に取れた
 *   状態 (`lastResolved`) を先に出して取り直す。スケルトンに戻らない (2026-11-30)。
 *   ⚠️ Provider を app/layout.tsx へ移す形も試したが、プロフィール編集の画像の欄が 2 つ描かれ、
 *   e2e/local/profile-avatar.spec.ts が落ちた (原因は未調査、one-more-time #438)。直せたら移して、
 *   `lastResolved` を消す
 * - SWR は導入しない (現状未依存)。Context で「複数インスタンスが 1 リクエストを共有」を
 *   実現するため、依存追加は不要 (YAGNI)。
 *
 * SSG/ISR 非破壊の維持 (LikeButton / 旧 AuthNav と同じ思想):
 * - 認証状態は cookie 依存で動的。Server Component (Layout/Header/Footer) で読むと記事ルート
 *   全体が動的化し ISR を壊す。よって認証取得は従来同様 **hydration 後のクライアント fetch**。
 *
 * 状態は 3 つ (2026-11-30、ヘッダーのログインの入口):
 * - `loading`: 取得前。SP のヘッダーはログインの欄を同じ大きさのスケルトンにする (SSR の HTML もこれ)。
 *   PC のヘッダー (`AuthNav`) はまだ未ログインとして出す (PC のヘッダーを Figma に合わせる時に直す)。
 *   以前は取得前を未ログインとして出していたため、ログイン済みの人にも一瞬「ログイン」が見えていた
 * - `guest`: 未ログイン。取得に失敗した時もここに倒す (登録への導線を出し、記事の閲覧は止めない)
 * - `authed`: ログイン済み
 * - login verify / onboarding 完了 / signOut はいずれも `window.location` のフルナビゲーション
 *   (= モジュールも読み直し) のため、`lastResolved` も消えて取り直す。古い状態は残らない
 */

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { getAuthNav } from '@/actions/auth';

export type AuthStatus = 'loading' | 'guest' | 'authed';

type AuthNavValue = {
  status: AuthStatus;
  /** `status === 'authed'`。取得前と未ログインを区別しない所 (OwnReviewStatus など) 向け */
  isAuthed: boolean;
};

const AuthNavContext = createContext<AuthNavValue>({ status: 'loading', isAuthed: false });

/**
 * 認証状態を購読する。Provider 配下の全インスタンスが同一の値 (1 回の getAuthNav 結果) を共有する。
 */
export function useAuthNav() {
  return useContext(AuthNavContext);
}

/**
 * このタブで最後に取れた状態。ページを移って Provider が作り直された時に、スケルトンへ戻さず先に出す。
 * 取り直しは毎回するので、ほかのタブでのログイン・ログアウトやセッションの期限切れの後は、取り直すまでの
 * 一瞬だけ古い状態が見える (古い「ログイン済み」のままログアウトを押すと、失敗の表示になる)。
 * effect の中でしか書かないので、サーバー (effect が走らない) では常に null のまま。最初の読み込みの
 * hydration は 'loading' で始まり、サーバーの HTML と食い違わない
 */
let lastResolved: Exclude<AuthStatus, 'loading'> | null = null;

export function AuthNavProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() => lastResolved ?? 'loading');

  useEffect(() => {
    let active = true;
    const resolve = (next: Exclude<AuthStatus, 'loading'>) => {
      lastResolved = next;
      if (active) setStatus(next);
    };
    getAuthNav()
      .then(state => resolve(state.isAuthed ? 'authed' : 'guest'))
      // 取得失敗は安全側 (未ログインの導線 = 登録への誘導) に倒す。記事の閲覧は止めない。
      .catch(() => resolve('guest'));
    return () => {
      active = false;
    };
  }, []);

  return (
    <AuthNavContext.Provider value={{ status, isAuthed: status === 'authed' }}>
      {children}
    </AuthNavContext.Provider>
  );
}

export default AuthNavProvider;
