import type { OccurrenceStatus } from '@revolution/schemas/occurrence';
import Link from 'next/link';

import { RemainingDaysBadge } from '@/components/atoms/badge/RemainingDaysBadge';
import { StatusBadge } from '@/components/atoms/badge/StatusBadge';
import { CardRating } from '@/components/molecules/reviews/CardRating';
import { getOccurrenceUrl } from '@/lib/event/event-url';
import { formatPeriod, formatPeriodTense } from '@/lib/occurrence/format';
import { toBadgeStatus } from '@/lib/occurrence/status';
import type { CardRating as CardRatingValue } from '@/lib/reviews/card-rating';
import type { SearchOccurrence } from '@/lib/search/search';

/**
 * 検索結果の開催 1 件 (Figma の 2. 検索結果 / 一覧、one-more-time #427)。
 * 検索の結果は作品も企画も会場も揃っていないので、トップの開催中のカード (`OngoingOccurrenceCard`) と同じく
 * 作品・企画名 + 会場名・種別・地域と期間を 1 枚に載せる。こちらはどの状態の開催も来るので、
 * 状態のバッジと、終わった開催の地色 (`EventOccurrenceCard` と同じアーカイブのトーン) を持つ。
 * 写真は開催の画像の置き場がまだ無いので出さない
 */

const surface: Record<OccurrenceStatus, string> = {
  ongoing: 'border-(--line-soft) bg-bg-elevated',
  scheduled: 'border-(--line-soft) bg-bg-elevated',
  unscheduled: 'border-(--line-soft) bg-bg-elevated',
  ended: 'border-archive-line bg-archive',
  cancelled: 'border-(--line-soft) bg-bg-elevated',
};

const body: Record<OccurrenceStatus, string> = {
  ongoing: 'text-ink-muted',
  scheduled: 'text-ink-muted',
  unscheduled: 'text-ink-muted',
  ended: 'text-archive-ink',
  cancelled: 'text-ink-muted',
};

export function SearchResultCard({
  occurrence,
  rating,
}: {
  occurrence: SearchOccurrence;
  rating: CardRatingValue;
}) {
  const region = [occurrence.prefecture, occurrence.city].filter(Boolean).join(' ');
  return (
    <Link
      href={getOccurrenceUrl(
        { id: occurrence.eventId, primaryCategory: occurrence.primaryCategory },
        occurrence.slug
      )}
      className={`flex flex-col gap-1.5 rounded-2xl border p-4 shadow-xs transition-colors hover:border-primary-300 ${surface[occurrence.status]}`}
    >
      <div className="flex flex-wrap items-center gap-1">
        <StatusBadge status={toBadgeStatus(occurrence.status)} />
        {/* 残日数は開催中だけ (開催前に出すと「開始まで」と読まれる。OccurrenceCard と同じ) */}
        {occurrence.status === 'ongoing' && <RemainingDaysBadge endsOn={occurrence.endsOn} />}
      </div>
      {occurrence.titles.length > 0 && (
        <p className="font-display text-xs text-primary-700">
          {occurrence.titles.map(title => title.name).join(' ・ ')}
        </p>
      )}
      <p
        className={`font-display font-bold leading-snug ${occurrence.status === 'ended' ? 'text-archive-ink' : 'text-ink-strong'}`}
      >
        {occurrence.venueName ? `${occurrence.eventName} ${occurrence.venueName}` : occurrence.eventName}
      </p>
      <span className="w-fit rounded-md bg-tag-type px-2 py-0.5 font-display text-xs font-bold text-white">
        {occurrence.primaryCategory.name}
      </span>
      <p className={`text-xs leading-relaxed ${body[occurrence.status]}`}>
        {region && <span className="mr-3">{region}</span>}
        <span className="font-numeric tabular-nums">{formatPeriod(occurrence.startsOn, occurrence.endsOn)}</span>
        {formatPeriodTense(occurrence.status, occurrence.startsOn)}
      </p>
      <CardRating rating={rating} />
    </Link>
  );
}
