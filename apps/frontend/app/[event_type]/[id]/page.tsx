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
 * ## 並びと PC の 2 カラム (Figma 5 の 2026-12 改訂: SP `328:1665` / PC `334:3211`)
 *
 * SP は 1 列で パンくず → h1・アイキャッチ・最新の記事・説明 → 企画全体のサマリ → 行った人のデータと抜粋
 * → 会場を選ぶ → コメント → この企画の記事 → 関連リンク → 他の企画。
 * PC は企画ページだけ 2 カラムにし (2026-12-07 BOSS 決定。方針書 D-10 を同日に改訂)、右の列に
 * 口コミを書く → サマリ → コメントへのジャンプ → 関連リンク を追従させる。コメントの欄はどの企画にもあるので、
 * 右の列も常にある。2 カラムは `lg` から (`md` では本文の列が約 340px に
 * なり、中の 2 列のカードが潰れる)。md〜lg は 1 列で、CTA と関連リンクは PC と同じ物を出す。
 *
 * DOM は SP の読む順 (ヘッダー → 右の列 → 本文の残り) に並べ、PC は grid の明示の配置で右の列に寄せる。
 * `order` で並べ替えたり列の箱を `display: contents` にしたりすると、読み上げとキー操作の順が見た目と
 * 食い違う (CSS Flexbox §5.4 は `order` を見た目だけの並べ替えに限る)。SP で位置の違う関連リンクだけは
 * 2 か所に置き、使わない側を `display: none` にする (読み上げには片方だけが出る)。
 *
 * - 記事は `event_data.event_slug` で企画に結び付ける (`selectEventArticles`)。最新の 1 本は h1 の下の大きなカード、
 *   2 本目からは「この企画の記事」。アイキャッチは最新の記事の `ogImage` が R2 の画像の時だけ出す
 * - 公式サイトは h1 の下に出さず、注意書きを添えて「関連リンク」に置く (開催の後に失効しやすいため)
 * - コメントは最初の 10 件と件数をここで読み (公開のクライアント、ISR のまま)、閲覧者ごとの状態は島が
 *   マウントの後に取る (`components/molecules/event/comments/`)
 * - 全会場共通情報タブは、データ源 (`event_attributes`) がまだ無いので出さない (`lib/event/queries.ts`)
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';

import { ArticleImage } from '@/components/molecules/ArticleImage';
import { EventComments } from '@/components/molecules/event/comments/EventComments';
import { EventCommentsJump } from '@/components/molecules/event/comments/EventCommentsJump';
import { EventArticles, EventLatestArticle } from '@/components/molecules/event/EventArticles';
import { EventRelatedLinks } from '@/components/molecules/event/EventRelatedLinks';
import { OccurrenceCard } from '@/components/molecules/OccurrenceCard';
import {
  EVENT_VENUES_ANCHOR,
  EventReviewBar,
  EventReviewPanel,
  EventReviewsDetail,
  EventSummaryCard,
} from '@/components/molecules/reviews/EventReviewsSummary';
import { ArticleGallery } from '@/components/organisms/ArticleGallery';
import { getEventReviewSummary } from '@/lib/reviews/event-summary';
import { reviewSectionMode } from '@revolution/reviews/eligibility';
import { getCategory } from '@/lib/category/queries';
import Layout from '@/components/templates/Layout';
import { getEventUrl } from '@/lib/event/event-url';
import { getTitleUrl } from '@/lib/title/title-url';
import { eventEyecatch, selectEventArticles } from '@/lib/event/articles';
import { fetchEventCommentsForPage } from '@/lib/event/comments';
import { groupOccurrencesByStatus, soonestOngoingDaysLeft } from '@/lib/event/grouping';
import { getEventDetail, listEventParams } from '@/lib/event/queries';
import { generateContentMetadata } from '@/lib/metadata';
import { getAllArticles } from '@/lib/mdx/articles';
import { formatPeriod } from '@/lib/occurrence/format';
import { toBadgeStatus } from '@/lib/occurrence/status';
import { isSafeHttpUrl } from '@/lib/url-safety';
import type { EventPageProps } from '@/types/page-props';

// 開催詳細ページと揃える (S3 の取り込み直後に反映されてほしい)。
export const revalidate = 120;

/** アイキャッチの表示幅。lg 以上は左の列 (w-main − 右の列 20rem − 間 2rem − 枠の余白)、それ未満は本文の幅 */
const EYECATCH_SIZES = '(max-width: 1023px) 90vw, 700px';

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

  // OGP の画像はページのアイキャッチと同じ (最新の記事の R2 の画像)。無ければサイトの既定の画像
  const eyecatch = eventEyecatch(selectEventArticles(getAllArticles(), data.event.slug));

  return generateContentMetadata({
    title: data.event.name,
    description,
    path: getEventUrl(data.event),
    imageUrl: eyecatch ?? undefined,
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
  const canReview = occurrences.some(occurrence => reviewSectionMode(occurrence.status) === 'full');
  // 口コミ (one-more-time #173。全会場の合算・行った人のデータ・抜粋) と、コメントの最初のページ
  const [reviewSummary, comments] = await Promise.all([
    canReview ? getEventReviewSummary(event.id, occurrences) : null,
    fetchEventCommentsForPage(event.id),
  ]);
  const ongoingCount = occurrences.filter(occurrence => occurrence.status === 'ongoing').length;
  const articles = selectEventArticles(getAllArticles(), event.slug);
  const [latestArticle, ...olderArticles] = articles;
  const eyecatch = eventEyecatch(articles);
  // スキーム検証の理由は `lib/url-safety.ts` を参照
  const officialUrl = isSafeHttpUrl(event.officialUrl) ? event.officialUrl : null;

  return (
    <Layout bottomBar={canReview ? <EventReviewBar ongoingCount={ongoingCount} /> : undefined}>
      <article className="mx-auto w-main py-section-sp md:py-section-pc lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-8">
        <nav aria-label="パンくず" className="mb-6 text-sm text-ink-muted lg:col-span-2">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href="/" className="hover:underline">
                ホーム
              </Link>
            </li>
            {titles.map(title => (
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

        <header className="mb-8 lg:col-start-1 lg:row-start-2 md:rounded-2xl md:border md:border-(--line-soft) md:bg-bg-elevated md:p-6">
          <h1 className="font-display text-3xl font-bold leading-tight text-ink-strong md:text-4xl/10">
            {event.name}
          </h1>
          {/* 画像を押すと拡大表示 (記事ページと同じ) */}
          {eyecatch && (
            <ArticleGallery>
              <ArticleImage src={eyecatch} alt={event.name} priority sizes={EYECATCH_SIZES} />
            </ArticleGallery>
          )}
          {latestArticle && (
            <div className={eyecatch ? '' : 'mt-6'}>
              <EventLatestArticle article={latestArticle} />
            </div>
          )}
          {event.description && (
            <p className={`text-ink-body ${latestArticle ? 'mt-6' : 'mt-4'}`}>
              {event.description}
            </p>
          )}
        </header>

        {/* 右の列。DOM はヘッダーの直後 (SP はここでサマリを読む)。lg 以上は 2 行にまたがせ、本文の終わりまで追従させる。
            ヘッダーは追従しないので、画面の上端から少し空けて止める。md〜lg は 1 列のまま、PC の CTA・コメントへのジャンプ・関連リンクをここに出す */}
        <aside
          aria-label="この企画の要点"
          // SP で中身があるのはサマリ (口コミを書ける会場がある時) だけ。無ければ空の欄にせず隠す。
          // 追従する時に画面より高ければ、列の中でスクロールさせる (下の関連リンクが隠れたままにならない)
          className={`${canReview ? '' : 'hidden'} mb-12 md:flex md:flex-col md:gap-4 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-2 lg:mb-0 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto`}
        >
          {/* SP は画面下の固定ボタン (`EventReviewBar`) が同じ役目なので、PC だけ */}
          {canReview && (
            <div className="hidden md:block">
              <EventReviewPanel
                ongoingCount={ongoingCount}
                daysLeft={soonestOngoingDaysLeft(occurrences)}
              />
            </div>
          )}
          {/* 口コミを書ける会場が無い企画 (開催前・日程未発表・中止だけ) は、評価の欄を出さない (カードと同じ) */}
          {reviewSummary && <EventSummaryCard summary={reviewSummary} />}
          {/* SP はコメントの欄が本文のすぐ下にあるので、PC だけ */}
          <div className="hidden md:block">
            <EventCommentsJump count={comments?.count ?? null} />
          </div>
          {/* 関連リンクは SP では本文の終わり近く (下) に出す。PC 用はこちら */}
          {officialUrl && (
            <div className="hidden md:block">
              <EventRelatedLinks officialUrl={officialUrl} />
            </div>
          )}
        </aside>

        <div className="flex min-w-0 flex-col lg:col-start-1 lg:row-start-3">
          {reviewSummary && <EventReviewsDetail summary={reviewSummary} className="mb-12" />}

          <section className="mb-12 scroll-mt-24" id={EVENT_VENUES_ANCHOR}>
            <h2 className="mb-1 font-display text-2xl font-bold text-ink-strong">会場を選ぶ</h2>
            <p className="mb-6 text-sm text-ink-muted">
              {occurrences.length > 0
                ? `${occurrences.length} 会場`
                : 'この企画の開催情報はまだ登録されていません。'}
            </p>

            {groups.map(group => (
              <div key={group.key} className="mb-8">
                <h3 className="mb-3 font-display text-sm font-bold tracking-wide text-ink-muted">
                  {group.label}
                  <span className="ml-2 font-numeric tabular-nums">{group.items.length}</span>
                </h3>
                {/* 横 1 行型のカードなので 2 列止まり (理由は `OccurrenceCard` の docstring)。 */}
                <ul className="grid gap-3 md:grid-cols-2" data-grid-layout="row">
                  {group.items.map(occurrence => (
                    <li key={occurrence.id}>
                      <OccurrenceCard
                        event={event}
                        occurrence={occurrence}
                        rating={occurrence.rating}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>

          <EventComments eventId={event.id} initial={comments} className="mb-12" />

          {olderArticles.length > 0 && <EventArticles articles={olderArticles} className="mb-12" />}

          {/* SP 用の関連リンク (PC は右の列)。どの幅でも片方は display: none なので、読み上げには 1 つだけ出る */}
          {officialUrl && (
            <EventRelatedLinks officialUrl={officialUrl} className="mb-12 md:hidden" />
          )}

          {relatedEvents.length > 0 && (
            <section>
              <h2 className="mb-4 font-display text-xl font-bold text-ink-strong">
                同じ作品の他の企画
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-grid-layout="block">
                {relatedEvents.map(related => (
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
        </div>
      </article>
    </Layout>
  );
}
