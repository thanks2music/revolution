'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { Menu, X } from 'lucide-react';

import { useSignOut } from '@/lib/auth/use-sign-out';
import {
  ACCOUNT_ITEMS,
  EXPLORE_ITEMS,
  MAIN_ITEMS,
  PREPARING_SUFFIX,
  type PreparingNavItem,
  type SiteNavItem,
} from '@/lib/site-nav';
import { cn } from '@/lib/utils';

/** メニューの <details> の id。ヘッダーの検索欄 (HeaderSearchToggle) が、開いた時に閉じ合うために使う */
export const SITE_MENU_ID = 'site-menu';

const ROW = 'font-display flex min-h-12 items-center border-b border-(--line-soft) text-sm';
/** 押せる行の色 (リンクとログアウト) */
const INTERACTIVE = 'text-ink-strong transition-colors hover:text-primary-600';
/** 見出し (探す・アカウント) の下の項目は、一段下げる (Figma の SP/Menu の左の余白 28px) */
const INDENT = 'pl-3';

function NavRow({
  item,
  indent,
  onNavigate,
}: {
  item: SiteNavItem | PreparingNavItem;
  indent?: boolean;
  onNavigate: () => void;
}) {
  if (item.preparing) {
    // デザインはあるがまだ作っていない項目 (用語「準備中」)。押せない灰色の文字として出す。
    // 押せないことは「(準備中)」の文字で伝える。aria-disabled は役割の無い span には定義されない
    // (WAI-ARIA 1.2 の aria-disabled は Used in Roles に挙がった役割だけ)
    return (
      <span className={cn(ROW, indent && INDENT, 'text-ink-disabled')}>
        {item.name}
        {PREPARING_SUFFIX}
      </span>
    );
  }
  return (
    <Link href={item.href} onClick={onNavigate} className={cn(ROW, indent && INDENT, INTERACTIVE)}>
      {item.name}
    </Link>
  );
}

function Heading({ children }: { children: string }) {
  return <p className="font-display pt-3 pb-1 text-[11px] font-bold text-ink-muted">{children}</p>;
}

/**
 * SP のヘッダーの ≡ のメニュー (Figma の SP/Menu「ログイン=済み」)。ログイン済みの時だけ置く
 * (ログイン前の右上は南京錠の「ログイン」。`HeaderAuthSlot`)。
 *
 * 項目は `lib/site-nav.ts` を正本にして PC の「探す ▾」「⋯」とそろえる。マイページは下のタブにあるので
 * メニューには入れない。
 *
 * `<details>` を素朴に使うとき、Next.js の client-side navigation 後も
 * `open` 属性が残ってしまい、リンク遷移後にメニューが画面を覆ったままになる。
 * Link クリック時に `open` を外すために最小限の Client Component として分離する
 * （Header 本体は Server Component のまま）。
 */
export const MobileNavDisclosure = () => {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const close = () => detailsRef.current?.removeAttribute('open');
  // ログアウトした後は今のページを読み直す (会員だけのページなら middleware が /login へ送る)
  const signOut = useSignOut();

  return (
    <details
      id={SITE_MENU_ID}
      ref={detailsRef}
      // 開いた時に、前のログアウトの失敗の表示を消す (閉じた後に失敗が返った時も、開き直せば消える)
      onToggle={event => {
        if (event.currentTarget.open) signOut.reset();
      }}
      className="group md:hidden [&>summary]:list-none [&>summary::-webkit-details-marker]:hidden"
    >
      <summary
        aria-label="メニューを開閉"
        className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-ink-strong transition-colors hover:bg-bg-tinted"
      >
        <span className="sr-only">メニュー</span>
        <Menu aria-hidden="true" className="size-[22px] group-open:hidden" strokeWidth={2} />
        <X aria-hidden="true" className="hidden size-[22px] group-open:block" strokeWidth={2} />
      </summary>
      <div className="absolute inset-x-0 top-full z-40 border-t bg-bg-elevated shadow-xs">
        <nav
          aria-label="グローバルナビゲーション (モバイル)"
          className="w-main mx-auto flex flex-col pb-1"
        >
          <Heading>探す</Heading>
          {EXPLORE_ITEMS.map(item => (
            <NavRow key={item.name} item={item} indent onNavigate={close} />
          ))}
          {MAIN_ITEMS.map(item => (
            <NavRow key={item.name} item={item} onNavigate={close} />
          ))}
          <Heading>アカウント</Heading>
          {ACCOUNT_ITEMS.map(item => (
            <NavRow key={item.name} item={item} indent onNavigate={close} />
          ))}
          <button
            type="button"
            onClick={signOut.run}
            disabled={signOut.isPending}
            className={cn(ROW, INDENT, INTERACTIVE, 'border-b-0 text-left disabled:opacity-60')}
          >
            {signOut.label}
          </button>
          {signOut.error && (
            <p role="alert" className={cn(INDENT, 'pb-3 text-sm text-status-cancelled')}>
              {signOut.error}
            </p>
          )}
        </nav>
      </div>
    </details>
  );
};

export default MobileNavDisclosure;
