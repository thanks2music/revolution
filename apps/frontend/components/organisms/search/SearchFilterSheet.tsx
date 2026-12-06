'use client';

import { useEffect, useRef } from 'react';

import type { FacetKey } from '@/lib/search/params';

import { FacetOptionList, type FacetGroup } from './SearchFilters';
import { SearchLink } from './SearchLink';

/** SP の欄の並び (Figma の 2. 検索結果: 作品 ▾・種別 ▾・状態 ▾・エリア ▾) */
const BUTTON_ORDER: { key: FacetKey; label: string }[] = [
  { key: 'title', label: '作品' },
  { key: 'type', label: '種別' },
  { key: 'status', label: '状態' },
  { key: 'pref', label: 'エリア' },
];

/**
 * SP の絞り込み (Figma の 2-B)。どの欄を押しても同じシートが下から開き、押した軸の所までスクロールする。
 * 選択肢はリンクなので、押すとページが新しい条件で描き直される (シートは開いたまま、件数も新しくなる)。
 * 下のボタンはシートを閉じるだけ。`<dialog>` の showModal で開くので、Esc と背景の外の操作の止め方はブラウザに任せる
 */
export function SearchFilterSheet({
  groups,
  total,
  clearHref,
}: {
  groups: FacetGroup[];
  total: number;
  clearHref: string | null;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const open = (key: FacetKey) => {
    dialogRef.current?.showModal();
    document.getElementById(`facet-sheet-${key}`)?.scrollIntoView({ block: 'start' });
  };
  const close = () => dialogRef.current?.close();

  // シートは SP だけ (md:hidden)。開いたまま幅が md 以上に広がると、見えないモーダルが残ってページを操作できなくなるので閉じる
  useEffect(() => {
    const md = window.matchMedia('(min-width: 48rem)');
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) dialogRef.current?.close();
    };
    md.addEventListener('change', onChange);
    return () => md.removeEventListener('change', onChange);
  }, []);
  const available = BUTTON_ORDER.filter(({ key }) =>
    groups.some(group => group.key === key && group.options.length > 0)
  );
  if (available.length === 0) return null;

  return (
    <>
      <div className="flex flex-wrap gap-1.5 md:hidden">
        {available.map(({ key, label }) => {
          const selected = groups.find(group => group.key === key)?.options.filter(o => o.selected).length ?? 0;
          return (
            <button
              key={key}
              type="button"
              onClick={() => open(key)}
              aria-haspopup="dialog"
              className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-3 text-xs font-bold ${
                selected > 0
                  ? 'border-primary-strong text-primary-700'
                  : 'border-(--line-soft) bg-bg-elevated text-ink-body'
              }`}
            >
              {label}
              {selected > 0 && <span className="font-numeric tabular-nums">{selected}</span>}
              <span aria-hidden="true">▾</span>
            </button>
          );
        })}
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby="facet-sheet-title"
        // 画面の下に寄せる (dialog は既定で中央に出る)
        className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-full rounded-t-2xl bg-bg-elevated p-0 backdrop:bg-black/35 md:hidden"
        onClick={event => {
          // 背景 (dialog の外側) を押したら閉じる
          if (event.target === event.currentTarget) close();
        }}
      >
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex items-center justify-between border-b border-(--line-soft) px-4 pt-4 pb-3">
            <h2 id="facet-sheet-title" className="font-display text-[17px] font-bold text-ink-strong">
              絞り込み
            </h2>
            {clearHref && (
              <SearchLink href={clearHref} scroll={false} className="text-[13px] text-primary-700 hover:underline">
                すべてクリア
              </SearchLink>
            )}
          </div>
          <div className="flex flex-col gap-4 overflow-y-auto px-4 py-4">
            {groups.map(group => (
              <FacetOptionList key={group.key} group={group} id={`facet-sheet-${group.key}`} />
            ))}
            <p className="text-[11px] text-ink-muted">
              同じ項目の中はどれかに当たる物、項目どうしはすべてに当たる物を出します。
            </p>
          </div>
          <div className="border-t border-(--line-soft) px-4 pt-3 pb-5">
            <button
              type="button"
              onClick={close}
              className="w-full rounded-xl bg-primary-strong py-3 font-display text-[15px] font-bold text-white hover:bg-primary-strong-hover"
            >
              <span className="font-numeric tabular-nums">{total}</span> 件の開催を見る
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
