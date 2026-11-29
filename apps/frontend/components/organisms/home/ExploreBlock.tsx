import Link from 'next/link';
import { BookOpen, Building2, CalendarDays, MapPin, Search, type LucideIcon } from 'lucide-react';

import type { ExploreHints } from '@/lib/home/explore';

/** タイルに出す件数 (`buildExploreHints` の既定の limit と同じ) */
const HINTS_SHOWN = 3;

type Tile = { title: string; href: string; hints: string[]; Icon: LucideIcon; iconClass: string };

/**
 * ホームの「探す」(Figma v5 のホームの Hero の下)。検索欄と、4 つのタイル (エリア・作品・企画・会場)。
 *
 * 検索の機能はまだ無いので、検索欄は押すと作品の一覧へ移るだけの欄にする (文字は打てない。2026-11-29 BOSS 確定)。
 * 打てるのに探せない欄は利用者を騙すことになるため。検索ができたら本物の入力欄にする
 */
export function ExploreBlock({ hints }: { hints: ExploreHints }) {
  const tiles: Tile[] = [
    {
      title: 'エリアで探す',
      href: '/areas',
      hints: hints.areas,
      Icon: MapPin,
      iconClass: 'bg-bg-tinted text-primary-600',
    },
    {
      title: '作品で探す',
      href: '/titles',
      hints: hints.titles,
      Icon: BookOpen,
      iconClass: 'bg-accent-yellow/40 text-accent-yellow-deep',
    },
    {
      title: '企画で探す',
      href: '/events',
      hints: hints.events,
      Icon: CalendarDays,
      iconClass: 'bg-success-surface text-success-ink',
    },
    {
      title: '会場で探す',
      href: '/venues',
      hints: hints.venues,
      Icon: Building2,
      iconClass: 'bg-bg-tinted text-primary-600',
    },
  ];

  return (
    <div className="flex flex-col gap-3 md:gap-4">
      <Link
        href="/titles"
        // 見えている文言を先頭に置き (WCAG 2.5.3)、行き先も伝える (検索ではなく作品の一覧へ移る)
        aria-label="作品名・イベント名・会場で検索 (作品の一覧へ)"
        className="flex items-center gap-2.5 rounded-2xl border border-primary-300 bg-bg-elevated px-3.5 py-3 text-sm text-ink-muted transition-colors hover:border-primary-500"
      >
        <Search aria-hidden="true" className="size-5 text-primary-600" />
        <span>作品名・イベント名・会場で検索</span>
      </Link>
      <ul className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-3">
        {tiles.map(({ title, href, hints: tileHints, Icon, iconClass }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex h-full flex-col gap-1 rounded-2xl border border-(--line-soft) bg-bg-elevated p-3 transition-colors hover:border-primary-300"
            >
              <span
                aria-hidden="true"
                className={`mb-1 flex size-8 items-center justify-center rounded-lg ${iconClass}`}
              >
                <Icon className="size-4" />
              </span>
              <span className="font-display text-sm font-bold text-ink-strong">{title}</span>
              {tileHints.length > 0 && (
                <span className="line-clamp-1 text-[11px] text-ink-muted">
                  {tileHints.slice(0, HINTS_SHOWN).join(' / ')}
                  {tileHints.length > HINTS_SHOWN && ' …'}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
