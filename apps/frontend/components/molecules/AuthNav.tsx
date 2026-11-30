'use client';

/**
 * PC のヘッダーの右端 (Figma の PC/Header の「ログイン=前 / 済み / 読み込み中」)。
 *
 * - 読み込み中: ボタンと同じ大きさのスケルトン。取得の前に「ログイン」を出すと、ログイン済みの人にも
 *   一瞬見える
 * - 未ログイン: 南京錠と「ログイン」の角丸の塗りのボタン。ログインと登録を兼ねる /login へ、今のページ
 *   (クエリも) を next に入れて送る
 * - ログイン済み: 「⋯」のメニュー (自分の口コミ・アカウント管理・2 段階認証 (準備中)・ログアウト)。
 *   通知のベルは one-more-time #403 で左に足す
 *
 * 欄は固定幅 110px (ログインのボタンの幅) で右寄せにし、どの状態でも検索欄の位置を変えない
 * (Figma の PC/Header の「ログインの欄」)。
 *
 * 認証状態は AuthNavProvider (Context) から読む。Header / Footer は Server Component のままにして、
 * 記事ルートの SSG/ISR を壊さない (取得は表示の後にクライアントから 1 回)。
 */

import Link from 'next/link';
import { Lock, MoreHorizontal } from 'lucide-react';

import { useAuthNav } from '@/components/molecules/AuthNavProvider';
import { LoginLink } from '@/components/molecules/LoginLink';
import { MENU_ITEM } from '@/components/molecules/PcNav';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useSignOut } from '@/lib/auth/use-sign-out';
import { ACCOUNT_ITEMS, PREPARING_SUFFIX } from '@/lib/site-nav';
import { cn } from '@/lib/utils';

const FOCUS_RING =
  'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2';

export function AuthNav() {
  return (
    <div className="flex w-[110px] shrink-0 items-center justify-end">
      <SlotContent />
    </div>
  );
}

function SlotContent() {
  const { status } = useAuthNav();

  if (status === 'authed') return <AccountMenu />;

  if (status === 'guest') {
    // 白文字の AA のため濃い色 (--primary-strong、白との比 5.46:1)
    return (
      <LoginLink
        className={cn(
          'font-display inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-primary-strong text-[13px] font-bold tracking-wide text-white transition-colors hover:bg-primary-strong-hover',
          FOCUS_RING
        )}
      >
        <Lock aria-hidden="true" className="size-4" strokeWidth={2.25} />
        ログイン
      </LoginLink>
    );
  }

  return <Skeleton className="h-9 w-full rounded-full" />;
}

/** 「⋯」のメニュー。項目は SP のメニューの「アカウント」と同じ (`lib/site-nav.ts`) */
function AccountMenu() {
  const signOut = useSignOut();

  return (
    <>
      {/* 開いた時に、前のログアウトの失敗の表示を消す (閉じた後に失敗が返った時も、開き直せば消える) */}
      <DropdownMenu onOpenChange={open => open && signOut.reset()}>
        <DropdownMenuTrigger
          aria-label="アカウントのメニュー"
          className={cn(
            'flex size-10 items-center justify-center rounded-full border border-(--line-soft) bg-bg-elevated text-ink-strong transition-colors hover:bg-bg-tinted',
            FOCUS_RING
          )}
        >
          <MoreHorizontal aria-hidden="true" className="size-5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="w-[220px] p-1.5">
          {ACCOUNT_ITEMS.map(item =>
            item.preparing ? (
              // デザインはあるがまだ作っていない項目 (用語「準備中」)。押せない灰色
              <DropdownMenuItem
                key={item.name}
                disabled
                className={cn(MENU_ITEM, 'text-ink-disabled data-disabled:opacity-100')}
              >
                {item.name}
                {PREPARING_SUFFIX}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuLinkItem
                key={item.name}
                render={<Link href={item.href} />}
                className={MENU_ITEM}
              >
                {item.name}
              </DropdownMenuLinkItem>
            )
          )}
          {/*
            失敗を見せるため、押してもメニューを閉じない (成功すると今のページを読み直す)。
            失敗の文は項目の中に出す。メニュー (role=menu) の子に menuitem 以外を置かないため
          */}
          <DropdownMenuItem
            closeOnClick={false}
            disabled={signOut.isPending}
            onClick={signOut.run}
            className={cn(MENU_ITEM, 'flex-col items-start gap-0.5')}
          >
            {signOut.label}
            {signOut.error && (
              // 項目にフォーカスがある間も赤のままにする (項目の class が中の文字の色を上書きするため !)
              <span className="text-xs text-status-cancelled!">{signOut.error}</span>
            )}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* 読み上げへの知らせは、メニューの外の live region で出す */}
      <p role="alert" className="sr-only">
        {signOut.error ?? ''}
      </p>
    </>
  );
}

export default AuthNav;
