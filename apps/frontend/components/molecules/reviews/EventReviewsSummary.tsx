import type { OccurrenceStatus } from '@revolution/schemas/occurrence';
import Link from 'next/link';

import type { EventReviewSummary } from '@/lib/reviews/event-summary';

import { ReviewExcerptCard } from './ReviewExcerptCard';
import { ReviewStars } from './ReviewStars';
import { VisitorData } from './ReviewStatsBars';

/** 「会場を選ぶ」の見出しの id (#5 の「会場ごとに見る」と固定ボタンの飛び先) */
export const EVENT_VENUES_ANCHOR = 'venues';

const STATUS_DOT = {
  ongoing: 'bg-primary-500',
  scheduled: 'bg-ink-muted',
  unscheduled: 'bg-(--line-strong)',
  ended: 'bg-accent-yellow-deep',
  cancelled: 'bg-status-cancelled',
} as const satisfies Record<OccurrenceStatus, string>;

/**
 * 企画全体のサマリ (全会場の合算、Figma 5 `8:2`、one-more-time #173)。星の分布は会場ごとに違うので出さない
 * (各開催のページで見る)。
 *
 * SP は本文の中にタイルで並べ、PC は右の列 (Figma 5-PC の 2026-12 改訂 `334:3211`) で 1 枚のカードにする。
 * 1 つの DOM を CSS で出し分けるので、ページは同じ部品を 1 回だけ置く
 */
export function EventSummaryCard({
  summary,
  className = '',
}: {
  summary: EventReviewSummary;
  className?: string;
}) {
  return (
    <section
      aria-labelledby="event-summary-heading"
      data-testid="event-summary"
      className={`flex flex-col gap-3 md:rounded-2xl md:border md:border-(--line-soft) md:bg-bg-elevated md:p-5 ${className}`}
    >
      <h2
        id="event-summary-heading"
        className="flex flex-wrap items-center gap-2 font-display text-xl font-bold text-ink-strong md:text-base"
      >
        企画全体のサマリ
        <span className="rounded-md border border-(--line-soft) px-1.5 py-0.5 text-[11px] font-normal text-ink-muted">
          全{summary.venueCount}会場の合算
        </span>
      </h2>
      <dl className="grid grid-cols-2 gap-2.5 md:gap-3">
        <Tile label="企画全体の平均" wide>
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
        <Tile label="開催の内訳" wide ruled={summary.photoCount !== null || summary.ratingRange !== null}>
          <ul className="flex flex-col gap-0.5 text-xs text-ink-body">
            {summary.statusCounts.map(({ status, label, count }) => (
              <li key={status} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`size-2 rounded-full ${STATUS_DOT[status]}`}
                />
                {label} {count}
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
  );
}

/**
 * 企画のページの口コミの本文側: 行った人のデータと、口コミの抜粋 (ネタバレを除く)。口コミが 0 件なら何も出さない
 */
export function EventReviewsDetail({
  summary,
  className = '',
}: {
  summary: EventReviewSummary;
  className?: string;
}) {
  if (summary.ratingCount === 0 && summary.excerpts.length === 0) return null;
  return (
    <div className={`flex flex-col gap-8 ${className}`} data-testid="event-reviews">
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

/**
 * サマリのタイル。PC の右の列では枠を外して 1 枚のカードの中に並べる:
 * `wide` は 2 列ぶち抜き (平均と内訳)、`ruled` は下に区切りの線 (内訳と、その下の写真・評価幅の間)
 */
function Tile({
  label,
  wide = false,
  ruled = false,
  children,
}: {
  label: string;
  wide?: boolean;
  ruled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`flex flex-col gap-1.5 rounded-2xl border border-(--line-soft) bg-bg-elevated p-3.5 md:rounded-none md:border-0 md:bg-transparent md:p-0 ${
        wide ? 'md:col-span-2' : ''
      } ${ruled ? 'md:border-b md:border-(--line-soft) md:pb-3' : ''}`}
    >
      <dt className="text-[11px] text-ink-muted">{label}</dt>
      <dd className="flex flex-col gap-1">{children}</dd>
    </div>
  );
}

/** 「会場を選んで口コミを書く」のボタン (SP の固定ボタンと PC の右の列で同じ見た目) */
const CTA_CLASS =
  'block rounded-2xl bg-primary-strong p-3 text-center font-display text-base font-bold text-white shadow-[0_4px_6px_rgb(11_147_213/0.3)] transition-colors hover:bg-primary-strong-hover';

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
        className={`flex-1 ${CTA_CLASS}`}
      >
        会場を選んで口コミを書く
      </Link>
    </div>
  );
}

/**
 * 残りの日数の文。会場が 2 つ以上なら、いちばん早く終わる会場の話だと分かるように書く
 * (「あと 3 日で終了」だけだと、企画全体が 3 日で終わるように読める)
 */
export function endingText(ongoingCount: number, daysLeft: number): string {
  const when = daysLeft === 0 ? '今日で終了します。' : `あと${daysLeft}日で終了します。`;
  return ongoingCount > 1 ? `いちばん早く終わる会場は、${when}` : when;
}

/**
 * PC の右の列の一番上 (Figma 5-PC の 2026-12 改訂 `334:3211`)。SP の固定ボタン (`EventReviewBar`) と同じ飛び先。
 * 固定ボタンは `md:hidden` なので、PC ではこちらだけが出る
 */
export function EventReviewPanel({
  ongoingCount,
  daysLeft,
}: {
  ongoingCount: number;
  /** 開催中でいちばん早く終わる会場の残り日数 (`soonestOngoingDaysLeft`)。null なら添えない */
  daysLeft: number | null;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-(--line-soft) bg-bg-elevated p-5">
      {ongoingCount > 0 && (
        <p className="text-sm text-ink-body">
          いま行ける会場は<span className="font-bold text-ink-strong">{ongoingCount}会場</span>。
          {daysLeft !== null && endingText(ongoingCount, daysLeft)}
        </p>
      )}
      <Link href={`#${EVENT_VENUES_ANCHOR}`} className={CTA_CLASS}>
        会場を選んで口コミを書く
      </Link>
      <p className="text-center text-[11px] text-ink-muted">口コミの投稿は、会場 (開催) のページから</p>
    </div>
  );
}
