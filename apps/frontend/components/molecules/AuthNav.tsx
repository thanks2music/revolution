'use client';

/**
 * 会員導線ナビ (Crescendolls 会員機能 / M4) — 認証状態で PC のヘッダーの右端の導線を出し分ける
 * Client Component。
 *
 * 設計 (LikeButton / getFavoriteState と同じ思想):
 * - 認証状態は cookie 依存で動的。Header / Footer は Server Component のままにして
 *   記事ルートの SSG/ISR を壊さないため、認証状態は **マウント後にクライアントから取得**
 *   する。記事本文の静的レンダリングは不変。
 * - **認証状態は AuthNavProvider (Context) から購読する** (Vercel 監査 / client-swr-dedup)。
 *   従来は導線の部品がそれぞれ getAuthNav() を呼び 1 ページで 3 往復していたが、Provider が
 *   マウント時に 1 回だけ取った値を、読む部品 (AuthNav・HeaderAuthSlot・OwnReviewStatus) が共有する。
 * - 未ログイン: 「ログイン / 登録」(→ /login、primary 塗りボタン)。
 * - ログイン済み: 「マイページ」(→ /mypage)。
 * - 解決前 (Provider の status が 'loading' の間、isAuthed は false) は、未ログイン導線
 *   (「ログイン / 登録」→ /login) を出す。SP はスケルトンにした (HeaderAuthSlot)。PC も Figma に
 *   合わせてスケルトンにする予定 (one-more-time #312)。
 *   /login は登録 + ログイン兼用のため、万一の解決遅延でも遷移先として安全。
 *   解決後にログイン済みなら「マイページ」へ差し替わる。
 *
 * PC のヘッダー右の導線 (md 以上)。SP の右上は `HeaderAuthSlot` (南京錠の「ログイン」/ ≡ のメニュー)。
 *
 * Sky×Lightning Editorial トークン厳守 (primary 青塗り / 罫線、紫グラデ・煽り文言なし)。
 */

import Link from 'next/link';

import { useAuthNav } from '@/components/molecules/AuthNavProvider';
import { LOGIN_PATH } from '@/lib/auth/login-href';

const LABELS = {
  loggedOut: 'ログイン / 登録',
  loggedIn: 'マイページ',
} as const;

const HREF = {
  loggedOut: LOGIN_PATH,
  loggedIn: '/mypage',
} as const;

export function AuthNav() {
  // 認証状態は AuthNavProvider (Context) から購読する (取得は Provider が 1 回だけ)。
  const { isAuthed } = useAuthNav();

  const label = isAuthed ? LABELS.loggedIn : LABELS.loggedOut;
  const href = isAuthed ? HREF.loggedIn : HREF.loggedOut;

  return (
    <Link
      href={href}
      className={
        isAuthed
          ? // ログイン済み: 静かなテキストリンク (nav と同トーン)。
            'font-display inline-flex min-h-11 items-center text-sm tracking-wide text-ink-strong transition-colors hover:text-primary-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2'
          : // 未ログイン: primary 塗りボタン (登録への一次導線)。白文字 AA のため濃色 token。
            'font-display inline-flex min-h-11 items-center bg-primary-strong px-5 text-sm tracking-wide text-white transition-colors hover:bg-primary-strong-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2'
      }
    >
      {label}
    </Link>
  );
}

export default AuthNav;
