/**
 * 企画ページ `/{種別}/{id}` (S2、2026-11-03 に `/events/{id}` から移動)
 *
 * ## 種別が食い違う URL は正しい URL へ転送する
 *
 * 識別子は ID で、種別 (第 1 階層) は分類の接頭辞。主分類は記事の取り込みで
 * 変わり得る (`execute-ingest.ts` は primary_category_id を記事側の値で毎回同期する)
 * ので、古い種別の URL も ID で企画を引き、`permanentRedirect` で正しい URL へ送る。
 * `categories` に無い種別 (旧 `/events/{id}` を含む) は `getCategory` で確かめて 404 にする。
 *
 * ⚠️ `dynamicParams = false` はこのルートに置けない。Next.js はルート内の 1 セグメントでも
 * `false` があるとルート全体を「事前生成以外は 404」にするため、新しい企画がビルドまで
 * 404 になる (理由と出典は `app/[event_type]/page.tsx`)。
 *
 * ## URL に slug を出さない理由
 *
 * `events.slug` は **upsert の自然キーであって URL 識別子ではない**。
 * 企画名は続報で表記が揺れるため slug も揺れる。URL に載せると、揺れるたびに
 * 正準 URL が変わる (2026-08-03 確定、`docs/schema/revolution-article-meta.md` §3)。
 *
 * ## S2 の時点で出さないブロック
 *
 * デザインは 6 ブロックを要求するが、**3 つはデータ源が存在しない**
 * (2026-08-14 実測)。評価サマリ = `reviews` 0 件 (S4) /
 * 全会場共通情報タブ = `event_attributes` テーブルが無い /
 * この企画の記事 = `article-index.json` が企画を特定できない (S3)。
 * 詳細は `lib/event/queries.ts` の docstring。
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';

import { OccurrenceCard } from '@/components/molecules/OccurrenceCard';
import {
  EVENT_VENUES_ANCHOR,
  EventReviewBar,
  EventReviewsSummary,
} from '@/components/molecules/reviews/EventReviewsSummary';
import { getEventReviewSummary } from '@/lib/reviews/event-summary';
import { reviewSectionMode } from '@revolution/reviews/eligibility';
import { getCategory } from '@/lib/category/queries';
import Layout from '@/components/templates/Layout';
import { getEventUrl } from '@/lib/event/event-url';
import { getTitleUrl } from '@/lib/title/title-url';
import { groupOccurrencesByStatus } from '@/lib/event/grouping';
import { getEventDetail, listEventParams } from '@/lib/event/queries';
import { generateContentMetadata } from '@/lib/metadata';
import { formatPeriod } from '@/lib/occurrence/format';
import { toBadgeStatus } from '@/lib/occurrence/status';
import { isSafeHttpUrl } from '@/lib/url-safety';
import type { EventPageProps } from '@/types/page-props';

// 開催詳細ページと揃える (S3 の取り込み直後に反映されてほしい)。
export const revalidate = 120;

export async function generateStaticParams() {
  return listEventParams();
}

export async function generateMetadata(props: EventPageProps): Promise<Metadata> {
  const { event_type, id } = await props.params;
  const data = await getEventDetail(id);

  // 種別が違う URL は本体が 404 か転送にするので、ここでは企画の情報を出さない。
  if (!data || data.event.primaryCategory.slug !== event_type) {
    return { title: '企画情報が見つかりません' };
  }

  const venueCount = data.occurrences.length;
  // ⚠️ `??` では**空文字を素通しして `<meta description="">` になる**
  //    (本文側は `&&` でガードしているので挙動が食い違っていた)。
  //    `description` は DB で NOT NULL ではなく、空白のみを拒否する CHECK も無い。
  const fallback = `${data.event.name} の開催情報${venueCount > 0 ? ` (${venueCount} 会場)` : ''}`;
  // ⚠️ 判定だけでなく**出力にも trim 済みの値**を使う。判定に trim を使いながら
  //    元の値を出すと、前後に空白を含む説明文がそのまま meta に載る。
  const trimmed = data.event.description?.trim();
  const description = trimmed ? trimmed : fallback;

  return generateContentMetadata({
    title: data.event.name,
    description,
    path: getEventUrl(data.event),
  });
}

export default async function EventPage(props: EventPageProps) {
  const { event_type, id } = await props.params;
  // ID が正準形でなければ DB に問い合わせずに null (スキャナのパスもここに来る)。
  const data = await getEventDetail(id);

  if (!data) notFound();
  // 種別の DB 確認は食い違うときだけ要る (一致すれば主分類の FK が実在を保証する)。
  // 未知の種別は 404 (旧 `/events/{id}` もここで 404 になる。2026-11-03 BOSS 確定)。
  if (data.event.primaryCategory.slug !== event_type) {
    if (!(await getCategory(event_type))) notFound();
    permanentRedirect(getEventUrl(data.event));
  }

  const { event, titles, occurrences, relatedEvents } = data;
  const groups = groupOccurrencesByStatus(occurrences);
  // 書ける (開催中・終了の) 会場が 1 つも無ければ、口コミの欄も固定ボタンも出さない
  const canReview = occurrences.some(
    (occurrence) => reviewSectionMode(occurrence.status) === 'full',
  );
  // 口コミ (one-more-time #173)。全会場の合算・行った人のデータ・抜粋
  const reviewSummary = canReview ? await getEventReviewSummary(event.id, occurrences) : null;
  const ongoingCount = occurrences.filter((occurrence) => occurrence.status === 'ongoing').length;

  return (
    <Layout bottomBar={canReview ? <EventReviewBar ongoingCount={ongoingCount} /> : undefined}>
      <article className="mx-auto w-main py-section-sp md:py-section-pc">
        <nav aria-label="パンくず" className="mb-6 text-sm text-ink-muted">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href="/" className="hover:underline">
                ホーム
              </Link>
            </li>
            {titles.map((title) => (
              <li key={title.slug} className="flex items-center gap-2">
                <span aria-hidden="true">/</span>
                <Link href={getTitleUrl(title.slug)} className="hover:underline">
                  {title.name}
                </Link>
              </li>
            ))}
            <li className="flex items-center gap-2">
              <span aria-hidden="true">/</span>
              <span aria-current="page">{event.name}</span>
            </li>
          </ol>
        </nav>

        <h1 className="mb-4 font-display text-3xl font-bold leading-tight text-ink-strong md:text-4xl/10">
          {event.name}
        </h1>

        {event.description && <p className="mb-6 text-ink-body">{event.description}</p>}

        {/* スキーム検証の理由は `lib/url-safety.ts` を参照。 */}
        {isSafeHttpUrl(event.officialUrl) && (
          <p className="mb-10">
            <a
              href={event.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary-700 underline"
            >
              公式サイト
            </a>
          </p>
        )}

        {/* 口コミを書ける会場が無い企画 (開催前・日程未発表・中止だけ) は、評価の欄を出さない (カードと同じ) */}
        {reviewSummary && (
          <EventReviewsSummary
            summary={reviewSummary}
            statuses={occurrences.map((occurrence) => occurrence.status)}
          />
        )}

        <section className="mb-12 scroll-mt-24" id={EVENT_VENUES_ANCHOR}>
          <h2 className="mb-1 font-display text-2xl font-bold text-ink-strong">会場を選ぶ</h2>
          <p className="mb-6 text-sm text-ink-muted">
            {occurrences.length > 0
              ? `${occurrences.length} 会場`
              : 'この企画の開催情報はまだ登録されていません。'}
          </p>

          {groups.map((group) => (
            <div key={group.key} className="mb-8">
              <h3 className="mb-3 font-display text-sm font-bold tracking-wide text-ink-muted">
                {group.label}
                <span className="ml-2 font-numeric tabular-nums">{group.items.length}</span>
              </h3>
              {/* 横 1 行型のカードなので 2 列止まり (理由は `OccurrenceCard` の docstring)。 */}
              <ul className="grid gap-3 md:grid-cols-2" data-grid-layout="row">
                {group.items.map((occurrence) => (
                  <li key={occurrence.id}>
                    <OccurrenceCard event={event} occurrence={occurrence} rating={occurrence.rating} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        {relatedEvents.length > 0 && (
          <section>
            <h2 className="mb-4 font-display text-xl font-bold text-ink-strong">
              同じ作品の他の企画
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-grid-layout="block">
              {relatedEvents.map((related) => (
                <li key={related.id}>
                  <Link
                    href={getEventUrl(related)}
                    className="block border border-(--line-soft) bg-bg-elevated p-4 font-display text-ink-strong hover:border-(--line-strong)"
                  >
                    {related.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </Layout>
  );
}
