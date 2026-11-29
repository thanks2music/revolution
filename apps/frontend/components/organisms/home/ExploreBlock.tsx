import Link from 'next/link';
import { BookOpen, Building2, CalendarDays, MapPin, type LucideIcon } from 'lucide-react';

import { SearchBox } from '@/components/organisms/search/SearchBox';

import type { ExploreHint, ExploreHints } from '@/lib/home/explore';

type Tile = { title: string; href: string; hints: ExploreHint; Icon: LucideIcon; iconClass: string };

/**
 * ホームの「探す」(Figma v5 のホームの Hero の下)。検索欄と、4 つのタイル (エリア・作品・企画・会場)。
 * 検索欄は送ると `/search?q=…` へ移る (one-more-time #427)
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
      <SearchBox variant="home" id="home-search" label="作品名・イベント名・会場で探す" />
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
              {tileHints.items.length > 0 && (
                <span className="line-clamp-1 text-[11px] text-ink-muted">
                  {tileHints.items.join(' / ')}
                  {tileHints.hasMore && ' …'}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
