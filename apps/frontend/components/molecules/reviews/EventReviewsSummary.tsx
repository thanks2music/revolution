import { reviewSectionMode } from '@revolution/reviews/eligibility';
import type { OccurrenceStatus } from '@revolution/schemas/occurrence';
import Link from 'next/link';

import type { EventReviewSummary } from '@/lib/reviews/event-summary';
import { OCCURRENCE_STATUS_LABELS } from '@/lib/occurrence/status';

import { ReviewExcerptCard } from './ReviewExcerptCard';
import { ReviewStars } from './ReviewStars';
import { VisitorData } from './ReviewStatsBars';

/** 「会場を選ぶ」の見出しの id (#5 の「会場ごとに見る」と固定ボタンの飛び先) */
export const EVENT_VENUES_ANCHOR = 'venues';

const STATUS_ORDER: OccurrenceStatus[] = [
  'ongoing',
  'scheduled',
  'unscheduled',
  'ended',
  'cancelled',
];
const STATUS_DOT: Record<OccurrenceStatus, string> = {
  ongoing: 'bg-primary-500',
  scheduled: 'bg-ink-muted',
  unscheduled: 'bg-(--line-strong)',
  ended: 'bg-accent-yellow-deep',
  cancelled: 'bg-status-cancelled',
};

/**
 * 企画のページの口コミ (Figma 5 `8:2`、one-more-time #173): 企画全体のサマリ (全会場の合算)・行った人のデータ・
 * 口コミの抜粋 (ネタバレを除く)。星の分布は会場ごとに違うので出さない (各開催のページで見る)
 */
export function EventReviewsSummary({
  summary,
  statuses,
}: {
  summary: EventReviewSummary;
  /** 開催の状態 (開催の内訳の件数に使う) */
  statuses: OccurrenceStatus[];
}) {
  // 合算に入るのは、口コミを書ける (開催中・終了の) 会場だけ
  const venueCount = statuses.filter(status => reviewSectionMode(status) === 'full').length;
  const counts = STATUS_ORDER.map(status => ({
    status,
    count: statuses.filter(s => s === status).length,
  })).filter(item => item.count > 0);

  return (
    <div className="mb-12 flex flex-col gap-8" data-testid="event-reviews">
      <section aria-labelledby="event-summary-heading" className="flex flex-col gap-3">
        <h2
          id="event-summary-heading"
          className="flex items-center gap-2 font-display text-xl font-bold text-ink-strong"
        >
          企画全体のサマリ
          <span className="rounded-md border border-(--line-soft) px-1.5 py-0.5 text-[11px] font-normal text-ink-muted">
            全{venueCount}会場の合算
          </span>
        </h2>
        <dl className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
          <Tile label="企画全体の平均">
            {summary.ratingAverage === null ? (
              <span className="text-sm text-ink-muted">口コミ 0件</span>
            ) : (
              <>
                <span className="flex items-baseline gap-1.5">
                  <span
                    data-testid="event-rating-average"
                    className="font-numeric text-3xl font-bold tabular-nums text-ink-strong"
                  >
                    {summary.ratingAverage.toFixed(1)}
                  </span>
                  <span className="font-numeric text-xs tabular-nums text-ink-muted">
                    {summary.ratingCount}件
                  </span>
                </span>
                <ReviewStars rating={summary.ratingAverage} className="text-base" />
              </>
            )}
          </Tile>
          <Tile label="開催の内訳">
            <ul className="flex flex-col gap-0.5 text-xs text-ink-body">
              {counts.map(({ status, count }) => (
                <li key={status} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`size-2 rounded-full ${STATUS_DOT[status]}`}
                  />
                  {OCCURRENCE_STATUS_LABELS[status]} {count}
                </li>
              ))}
            </ul>
          </Tile>
          {summary.photoCount !== null && (
            <Tile label="投稿写真">
              <span className="font-numeric text-xl font-bold tabular-nums text-ink-strong">
                {summary.photoCount}枚
              </span>
            </Tile>
          )}
          {summary.ratingRange && (
            <Tile label="会場別の評価幅">
              <span className="font-numeric text-xl font-bold tabular-nums text-ink-strong">
                {summary.ratingRange.min.toFixed(1)} – {summary.ratingRange.max.toFixed(1)}
              </span>
            </Tile>
          )}
        </dl>
        {summary.ratingCount > 0 && (
          <p className="text-[11px] text-ink-muted">
            星の分布 (5→1) は会場ごとに異なるため、各開催のページで確認できます。
          </p>
        )}
      </section>

      {summary.ratingCount > 0 && (
        <div className="flex flex-col gap-2">
          <VisitorData stats={summary.stats} reviewCount={summary.ratingCount} />
          <p className="text-[11px] text-ink-muted">
            会場ごとに入り方や混み方は違います。会場ごとのデータは、各会場の開催ページで見られます。
          </p>
        </div>
      )}

      {summary.excerpts.length > 0 && (
        <section aria-labelledby="event-excerpts-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="event-excerpts-heading"
              className="font-display text-xl font-bold text-ink-strong"
            >
              口コミの抜粋
            </h2>
            <Link
              href={`#${EVENT_VENUES_ANCHOR}`}
              className="font-display text-sm font-bold text-primary-700 hover:underline"
            >
              会場ごとに見る →
            </Link>
          </div>
          <ul className="grid gap-2.5 md:grid-cols-2">
            {summary.excerpts.map(review => (
              <li key={review.id}>
                <ReviewExcerptCard review={review} />
              </li>
            ))}
          </ul>
          <p className="rounded-xl bg-bg-tinted px-3 py-2 text-[11px] text-ink-muted">
            ネタバレを含む口コミは抜粋に出しません
          </p>
        </section>
      )}
    </div>
  );
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-2xl border border-(--line-soft) bg-bg-elevated p-3.5">
      <dt className="text-[11px] text-ink-muted">{label}</dt>
      <dd className="flex flex-col gap-1">{children}</dd>
    </div>
  );
}

/**
 * 企画のページの固定ボタン (Figma 5 の下端)。書く開催を選ぶため、同じページの「会場を選ぶ」へ飛ぶ。
 * いま行ける (開催中の) 会場の数を添える
 */
export function EventReviewBar({ ongoingCount }: { ongoingCount: number }) {
  return (
    <div className="mx-auto flex max-w-md items-center gap-2">
      {ongoingCount > 0 && (
        <p className="shrink-0 text-xs leading-snug text-ink-muted">
          いま行けるのは
          <br />
          <span className="font-bold text-ink-strong">{ongoingCount}会場</span>
        </p>
      )}
      <Link
        href={`#${EVENT_VENUES_ANCHOR}`}
        className="block flex-1 rounded-2xl bg-primary-strong p-3 text-center font-display text-base font-bold text-white shadow-[0_4px_6px_rgb(11_147_213/0.3)] transition-colors hover:bg-primary-strong-hover"
      >
        会場を選んで口コミを書く
      </Link>
    </div>
  );
}
