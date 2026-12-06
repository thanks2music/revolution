import Link from 'next/link';
import { Check } from 'lucide-react';

import type { FacetKey } from '@/lib/search/params';

/**
 * 検索の絞り込みの選択肢 (Figma の 2-PC の左の列・2-B のシート、one-more-time #427)。
 * 選択肢は「押すとその値を足す / 外す URL」へのリンクにする (JS が無くても動き、戻るで前の条件に戻れる)。
 * 件数は、語と他の軸で絞った後の数 (`lib/search/search.ts`)
 *
 * 条件を変えるリンクには rel="nofollow" を付ける。値を足すたびに URL が増え、組み合わせが無限にあるため
 * (クローラーに辿らせない。app/search/page.tsx の metadata と app/robots.ts も同じ理由)
 */

export type FacetLink = { value: string; label: string; count: number; selected: boolean; href: string };
export type FacetGroup = { key: FacetKey; options: FacetLink[] };

const FACET_TITLES: Record<FacetKey, string> = {
  status: '開催状態',
  pref: 'エリア',
  type: '種別',
  title: '作品',
};

function CheckRow({ option }: { option: FacetLink }) {
  return (
    <Link
      href={option.href}
      scroll={false}
      rel="nofollow"
      aria-current={option.selected ? 'true' : undefined}
      className="flex min-h-9 items-center gap-2.5 rounded-md text-sm text-ink-strong hover:bg-bg-tinted"
    >
      <span
        aria-hidden="true"
        className={`flex size-5 shrink-0 items-center justify-center rounded-[5px] border ${
          option.selected ? 'border-primary-strong bg-primary-strong text-white' : 'border-(--line-soft) bg-bg-elevated'
        }`}
      >
        {option.selected && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span>{option.label}</span>
      <span className="font-numeric text-xs tabular-nums text-ink-muted">{option.count}</span>
      {option.selected && <span className="sr-only">(選択中。押すと外す)</span>}
    </Link>
  );
}

function ChipOption({ option }: { option: FacetLink }) {
  return (
    <Link
      href={option.href}
      scroll={false}
      rel="nofollow"
      aria-current={option.selected ? 'true' : undefined}
      className={`inline-flex min-h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-bold transition-colors ${
        option.selected
          ? 'border-tag-type bg-tag-type text-white'
          : 'border-(--line-soft) bg-bg-elevated text-ink-body hover:border-primary-300'
      }`}
    >
      {option.label}
      <span className={`font-numeric tabular-nums ${option.selected ? 'text-white/80' : 'text-ink-muted'}`}>
        {option.count}
      </span>
      {option.selected && <span className="sr-only">(選択中。押すと外す)</span>}
    </Link>
  );
}

/** 1 つの軸の選択肢。種別はチップ、それ以外はチェックの行 (Figma の 2-PC) */
export function FacetOptionList({ group, id }: { group: FacetGroup; id?: string }) {
  if (group.options.length === 0) return null;
  return (
    <section id={id} aria-label={FACET_TITLES[group.key]} className="flex scroll-mt-4 flex-col gap-1.5">
      <h3 className="text-xs font-bold text-ink-muted">{FACET_TITLES[group.key]}</h3>
      {group.key === 'type' ? (
        <div className="flex flex-wrap gap-1.5">
          {group.options.map(option => (
            <ChipOption key={option.value} option={option} />
          ))}
        </div>
      ) : (
        <ul className="flex flex-col">
          {group.options.map(option => (
            <li key={option.value}>
              <CheckRow option={option} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** PC の左の列 (md 以上) */
export function SearchFilterPanel({ groups, clearHref }: { groups: FacetGroup[]; clearHref: string | null }) {
  return (
    <aside
      aria-label="絞り込み"
      className="hidden flex-col gap-4 self-start rounded-2xl border border-(--line-soft) bg-bg-elevated p-4 md:flex"
    >
      <div className="flex items-center justify-between">
        <h2 className="font-display font-bold text-ink-strong">絞り込み</h2>
        {clearHref && (
          <Link href={clearHref} scroll={false} rel="nofollow" className="text-xs text-primary-700 hover:underline">
            すべてクリア
          </Link>
        )}
      </div>
      {groups.map(group => (
        <FacetOptionList key={group.key} group={group} />
      ))}
    </aside>
  );
}

export type ActiveChip = { label: string; removeHref: string };

/** 選んでいる条件のチップ (× で外す) */
export function ActiveFilterChips({ chips, clearHref }: { chips: ActiveChip[]; clearHref: string | null }) {
  if (chips.length === 0) return null;
  return (
    <ul className="flex flex-wrap items-center gap-1.5" aria-label="選んでいる条件">
      {chips.map(chip => (
        <li key={chip.removeHref}>
          <Link
            href={chip.removeHref}
            scroll={false}
            rel="nofollow"
            className="inline-flex min-h-7 items-center gap-1 rounded-full bg-primary-strong px-3 text-xs font-bold text-white hover:bg-primary-strong-hover"
          >
            {chip.label}
            <span aria-hidden="true">✕</span>
            <span className="sr-only">を外す</span>
          </Link>
        </li>
      ))}
      {clearHref && (
        <li className="hidden md:block">
          <Link href={clearHref} scroll={false} rel="nofollow" className="text-xs text-ink-muted hover:underline">
            条件をクリア
          </Link>
        </li>
      )}
    </ul>
  );
}
