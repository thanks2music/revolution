import Link from 'next/link';
import { BookOpen, Building2, CalendarDays, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { getEventUrl } from '@/lib/event/event-url';
import type { SearchResult, TitleHit } from '@/lib/search/search';
import { getTitleUrl } from '@/lib/title/title-url';
import { getVenueUrl } from '@/lib/venue/venue-url';

/**
 * 検索結果の上の節 (Figma の 2-A・部品「検索/小カード」「検索/作品カード(大)」、one-more-time #427)。
 * 語のどれかが名前に当たった作品・企画・会場。並びは作品 → 企画 → 会場で、当たる物が無い節は出さない。
 * 語が 1 つの作品にちょうど一致した時は、その作品を大きいカードにする
 */

type Tone = 'title' | 'event' | 'venue';

const TONE: Record<Tone, { Icon: LucideIcon; className: string }> = {
  // ホームの「探す」のタイルと同じ色の組み合わせ
  title: { Icon: BookOpen, className: 'bg-accent-yellow/40 text-accent-yellow-deep' },
  event: { Icon: CalendarDays, className: 'bg-success-surface text-success-ink' },
  venue: { Icon: Building2, className: 'bg-bg-tinted text-primary-600' },
};

function ToneIcon({ tone, size = 'md' }: { tone: Tone; size?: 'sm' | 'md' }) {
  const { Icon, className } = TONE[tone];
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-lg ${className} ${size === 'md' ? 'size-8' : 'size-5'}`}
    >
      <Icon className={size === 'md' ? 'size-4' : 'size-3'} />
    </span>
  );
}

function SmallCard({ href, tone, name, sub }: { href: string; tone: Tone; name: string; sub: string }) {
  return (
    <Link
      href={href}
      className="flex w-60 shrink-0 items-center gap-2.5 rounded-xl border border-(--line-soft) bg-bg-elevated px-3 py-2.5 transition-colors hover:border-primary-300 md:w-auto"
    >
      <ToneIcon tone={tone} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="line-clamp-1 font-display text-[13px] font-bold text-ink-strong">{name}</span>
        <span className="line-clamp-1 text-[11px] text-ink-muted">{sub}</span>
      </span>
    </Link>
  );
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h2 className="font-display text-[15px] font-bold text-ink-strong">
        {title} <span className="font-numeric tabular-nums">({count})</span>
      </h2>
      {/* SP は横に流す。PC は縦に並べる (Figma の 2-A-PC) */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-col md:overflow-visible md:px-0 md:pb-0">
        {children}
      </div>
    </section>
  );
}

function TitleCard({ title }: { title: TitleHit }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-(--line-soft) bg-bg-elevated p-4">
      <div className="flex items-center gap-3">
        <ToneIcon tone="title" />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[11px] font-bold text-ink-muted">作品</span>
          <p className="font-display text-lg font-bold leading-snug text-ink-strong">{title.name}</p>
          <p className="text-xs text-ink-muted">
            開催 <span className="font-numeric tabular-nums">{title.occurrenceCount}</span> 件 ・ 口コミ{' '}
            <span className="font-numeric tabular-nums">{title.reviewCount}</span> 件
          </p>
        </div>
      </div>
      <Link
        href={getTitleUrl(title.slug)}
        className="rounded-xl bg-primary-strong px-4 py-3 text-center font-display text-sm font-bold text-white transition-colors hover:bg-primary-strong-hover"
      >
        {title.name}の作品ページへ →
      </Link>
    </div>
  );
}

export function SearchSections({ result }: { result: SearchResult }) {
  const { exactTitle, titles, events, venues, sectionTotals } = result;
  if (!exactTitle && titles.length === 0 && events.length === 0 && venues.length === 0) return null;

  return (
    <div className="flex flex-col gap-4 md:grid md:grid-cols-2 md:items-start md:gap-4">
      {exactTitle && <TitleCard title={exactTitle} />}
      {titles.length > 0 && (
        <Group title={exactTitle ? 'ほかの作品' : '作品'} count={sectionTotals.titles}>
          {titles.map(title => (
            <SmallCard
              key={title.slug}
              href={getTitleUrl(title.slug)}
              tone="title"
              name={title.name}
              sub={`開催 ${title.occurrenceCount} 件`}
            />
          ))}
        </Group>
      )}
      {events.length > 0 && (
        <Group title="企画" count={sectionTotals.events}>
          {events.map(event => (
            <SmallCard
              key={event.id}
              href={getEventUrl(event)}
              tone="event"
              name={event.name}
              sub={`${event.primaryCategory.name}・${event.venueCount} 会場`}
            />
          ))}
        </Group>
      )}
      {venues.length > 0 && (
        <Group title="会場" count={sectionTotals.venues}>
          {venues.map(venue => (
            <SmallCard
              key={venue.slug}
              href={getVenueUrl(venue.slug)}
              tone="venue"
              name={venue.name}
              sub={venue.region || `開催 ${venue.occurrenceCount} 件`}
            />
          ))}
        </Group>
      )}
    </div>
  );
}
