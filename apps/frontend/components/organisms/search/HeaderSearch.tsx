'use client';

import { Search, X } from 'lucide-react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { SEARCH_PATH } from '@/lib/search/constants';

import { SITE_MENU_ID } from '@/components/molecules/MobileNavDisclosure';

import { SearchBox } from './SearchBox';

/** 今の場所。`/search` にいる時は、今の語も返す (入力欄に残す。ほかのページでは空) */
function useLocationQuery() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return {
    location: `${pathname}?${searchParams.toString()}`,
    query: pathname === SEARCH_PATH ? (searchParams.get('q') ?? '') : '',
  };
}

/**
 * PC のヘッダーの検索欄 (Figma の PC/Header)。常に見えている。
 * `useSearchParams` を使うので、呼び出し側で Suspense に包む (静的なページの描画を止めないため)
 */
export function HeaderSearchForm() {
  const { query } = useLocationQuery();
  // 語が変わったら入力欄を作り直して、今の語を出す (defaultValue は最初の描画にしか効かない)
  return (
    <SearchBox key={query} variant="header" id="header-search" label="サイト内を検索" defaultValue={query} />
  );
}

/**
 * SP のヘッダーの虫眼鏡 (Figma の SP/Header・2-C)。押すとヘッダーのすぐ下に検索欄が開き、すぐ打てる。
 *
 * iOS の Safari は、利用者の操作の中でフォーカスした時だけキーボードを出す。開いた後の描画 (useEffect)
 * でフォーカスするとキーボードが出ないので、`flushSync` で欄を描いてから、押した処理の中でフォーカスする
 */
export function HeaderSearchToggle() {
  // 開いた時の場所を覚え、今の場所と同じ時だけ開く。ページを移ると (送った後も) 自然に閉じる
  const { location, query } = useLocationQuery();
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const open = openedAt === location;
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // ≡ のメニュー (MobileNavDisclosure の <details>) と重ならないよう、どちらかを開いたらもう一方を閉じる
  // メニューはログイン状態を取った後に (ログイン済みの時だけ) 現れるので、document で受ける。
  // toggle は泡立たないため、capture で拾う
  const menu = () => document.getElementById(SITE_MENU_ID) as HTMLDetailsElement | null;
  useEffect(() => {
    const onToggle = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLDetailsElement && target.id === SITE_MENU_ID && target.open) {
        setOpenedAt(null);
      }
    };
    document.addEventListener('toggle', onToggle, true);
    return () => document.removeEventListener('toggle', onToggle, true);
  }, []);

  const toggle = () => {
    if (!open) menu()?.removeAttribute('open');
    flushSync(() => setOpenedAt(open ? null : location));
    if (!open) inputRef.current?.focus();
  };
  // 閉じたら虫眼鏡にフォーカスを戻す (隠れた欄にフォーカスが残ると、キーボードの位置が分からなくなる)
  const close = () => {
    setOpenedAt(null);
    buttonRef.current?.focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={open ? '検索を閉じる' : '検索を開く'}
        aria-expanded={open}
        aria-controls="header-search-panel"
        onClick={toggle}
        className="flex h-10 w-10 items-center justify-center rounded-full text-ink-strong transition-colors hover:bg-bg-tinted"
      >
        <Search aria-hidden="true" className="size-[22px]" strokeWidth={2} />
      </button>
      <div
        id="header-search-panel"
        hidden={!open}
        className="absolute inset-x-0 top-full z-40 border-t bg-bg-elevated shadow-xs"
        onKeyDown={event => {
          if (event.key === 'Escape') close();
        }}
        // 送ったら閉じる (同じ語を送り直して URL が変わらない時も)
        onSubmit={() => setOpenedAt(null)}
      >
        <div className="w-main mx-auto flex items-center gap-2 py-2.5">
          <div className="flex-1">
            <SearchBox
              key={query}
              variant="page"
              id="header-search-sp"
              label="サイト内を検索"
              defaultValue={query}
              inputRef={inputRef}
            />
          </div>
          <button
            type="button"
            aria-label="検索を閉じる"
            onClick={close}
            className="flex h-10 w-10 items-center justify-center rounded-full text-ink-muted hover:bg-bg-tinted"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
      </div>
    </>
  );
}

/**
 * 静的に描いたページで、HeaderSearchToggle が動き出すまでの代わり (同じ見た目。押すと `/search` へ移る)。
 * 代わりを置かないと、読み込みの後に虫眼鏡が現れてヘッダーの並びがずれる
 */
export function HeaderSearchToggleFallback() {
  return (
    <a
      href={SEARCH_PATH}
      aria-label="検索を開く"
      className="flex h-10 w-10 items-center justify-center rounded-full text-ink-strong"
    >
      <Search aria-hidden="true" className="size-[22px]" strokeWidth={2} />
    </a>
  );
}
