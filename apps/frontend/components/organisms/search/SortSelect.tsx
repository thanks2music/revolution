'use client';

import { useRouter } from 'next/navigation';

import { SEARCH_SORTS, SORT_LABELS, type SearchSort } from '@/lib/search/params';

/**
 * PC の並び替え (Figma の 2-PC の右上「終了間近順 ▾」)。選ぶとその並びの URL へ移る。
 * 各並びの URL はサーバーで作って渡す (今の条件を保ったまま、1 ページ目に戻す)
 */
export function SortSelect({ value, hrefs }: { value: SearchSort; hrefs: Record<SearchSort, string> }) {
  const router = useRouter();
  return (
    <label className="hidden items-center gap-2 text-xs text-ink-muted md:flex">
      <span className="sr-only">並び替え</span>
      <select
        value={value}
        onChange={event => router.push(hrefs[event.target.value as SearchSort], { scroll: false })}
        className="rounded-full border border-(--line-soft) bg-bg-elevated px-3 py-1.5 text-xs text-ink-strong"
      >
        {SEARCH_SORTS.map(sort => (
          <option key={sort} value={sort}>
            {SORT_LABELS[sort]}
          </option>
        ))}
      </select>
    </label>
  );
}
