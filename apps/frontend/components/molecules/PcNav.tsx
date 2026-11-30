'use client';

import Link from 'next/link';
import { ChevronDown } from 'lucide-react';

import { useAuthNav } from '@/components/molecules/AuthNavProvider';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EXPLORE_ITEMS, MAIN_ITEMS } from '@/lib/site-nav';
import { cn } from '@/lib/utils';

const NAV_LINK =
  'font-display inline-flex min-h-10 items-center text-sm font-bold tracking-wide text-ink-strong transition-colors hover:text-primary-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2';

/** メニューの中の項目 (Figma の「探す ▾」「⋯」の行。高さ 41・左右 18) */
export const MENU_ITEM = 'px-[18px] py-2.5 text-sm text-ink-strong';

/**
 * PC のヘッダーのナビ (Figma の PC/Header)。探す ▾ / 新着記事 / 口コミを書く / マイページ (ログイン済みだけ)。
 * 項目は SP のメニューと同じ `lib/site-nav.ts` を使う。
 *
 * マイページはログイン状態が決まってから出す (取得前とログイン前は出さない。one-more-time #377)。
 * 右の端に足すだけなので、出ても他の項目は動かない。
 */
export function PcNav() {
  const { status } = useAuthNav();
  return (
    <nav aria-label="グローバルナビゲーション" className="flex items-center gap-5 lg:gap-6">
      <ExploreMenu />
      {MAIN_ITEMS.map(item => (
        <Link key={item.href} href={item.href} className={NAV_LINK}>
          {item.name}
        </Link>
      ))}
      {status === 'authed' && (
        <Link href="/mypage" className={NAV_LINK}>
          マイページ
        </Link>
      )}
    </nav>
  );
}

/**
 * 「探す ▾」。マウスを乗せると開く (Base UI の Menu.Trigger の openOnHover)。クリックとキーボードでも開く。
 */
function ExploreMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        openOnHover
        delay={100}
        closeDelay={150}
        className={cn(NAV_LINK, 'gap-1')}
      >
        探す
        <ChevronDown aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-[220px] p-1.5">
        {EXPLORE_ITEMS.map(item => (
          <DropdownMenuLinkItem
            key={item.href}
            render={<Link href={item.href} />}
            className={MENU_ITEM}
          >
            {item.name}
          </DropdownMenuLinkItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
