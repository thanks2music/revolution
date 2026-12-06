import { expect, test } from '@playwright/test';

import { getEventUrl } from '../../lib/event/event-url';
import { getTitleUrl } from '../../lib/title/title-url';
import { createTestDataScope, jstDate, type TestDataScope } from '../../test-support/test-data';

/**
 * 口コミを開催のページの外に出す (one-more-time #173): #1 の新着・#4 の作品の口コミ・#5 の企画の口コミ・
 * 口コミの一覧。公開中の口コミは service role で直接作る (投稿と審査は review-submit.spec.ts が通す)。
 */
let data: TestDataScope;

test.beforeEach(() => {
  data = createTestDataScope();
});

test.afterEach(async () => {
  await data.cleanup();
});

/** 公開中の口コミを作る (それぞれ別の会員)。新しい物ほど後に作る */
async function publish(
  occurrenceId: number,
  fields: {
    rating: number;
    body: string;
    visited_on: string;
    attendance?: string;
    has_spoiler?: boolean;
  }
) {
  const author = await data.createMember();
  const { error } = await data.admin.from('reviews').insert({
    occurrence_id: occurrenceId,
    user_id: author.userId,
    status: 'published',
    submitted_at: new Date().toISOString(),
    ...fields,
  });
  if (error) throw error;
}

test('企画・作品・トップ・一覧に口コミを出し、ネタバレの本文は出さない', async ({ page }) => {
  const event = await data.createEvent();
  const title = await data.createTitle({ eventIds: [event.id] });
  const ongoing = await data.createOccurrence({
    eventId: event.id,
    verified: true,
    startsOn: jstDate(-10),
    endsOn: jstDate(20),
  });
  const ended = await data.createOccurrence({
    eventId: event.id,
    verified: true,
    startsOn: jstDate(-40),
    endsOn: jstDate(-20),
  });
  await publish(ongoing.id, {
    rating: 5,
    body: '抜粋に出る口コミ',
    visited_on: jstDate(-1),
    attendance: 'walk_in',
  });
  await publish(ongoing.id, {
    rating: 3,
    body: 'ネタバレの本文',
    visited_on: jstDate(-1),
    has_spoiler: true,
  });
  await publish(ended.id, {
    rating: 4,
    body: '終わった開催の口コミ',
    visited_on: jstDate(-25),
    attendance: 'reservation',
  });

  // #5 企画: 全会場の合算 (PC は右の列)・行った人のデータ・抜粋 (ネタバレを除く)・口コミを書く導線
  await page.goto(getEventUrl({ id: event.id, primaryCategory: { slug: event.categorySlug } }));
  await expect(page.getByTestId('event-summary').getByTestId('event-rating-average')).toHaveText('4.0');
  const eventReviews = page.getByTestId('event-reviews');
  await expect(eventReviews.getByTestId('visitor-data')).toContainText('口コミ3件から');
  const excerpts = eventReviews.getByTestId('review-excerpt');
  await expect(excerpts).toHaveCount(2);
  await expect(eventReviews).toContainText('終わった開催の口コミ');
  await expect(eventReviews).toContainText('抜粋に出る口コミ');
  await expect(eventReviews).not.toContainText('ネタバレの本文');
  // 導線は 2 つ: SP の固定ボタン (Layout の bottomBar は md:hidden) と、PC の右の列 (hidden md:block)。
  // どの幅でも見えるのは片方だけ
  const ctas = page.locator('a', { hasText: '会場を選んで口コミを書く' });
  await expect(ctas).toHaveCount(2);
  for (const cta of await ctas.all()) await expect(cta).toHaveAttribute('href', '#venues');
  await expect(ctas.visible()).toHaveCount(1);

  // #4 作品: 新しい 2 件 (ネタバレは本文を置き換える) と、すべて見る
  await page.goto(getTitleUrl(title.slug));
  const titleReviews = page.getByTestId('title-reviews');
  await expect(titleReviews.getByTestId('review-excerpt')).toHaveCount(2);
  await expect(titleReviews.getByTestId('review-excerpt-spoiler')).toHaveCount(1);
  await expect(titleReviews).not.toContainText('ネタバレの本文');
  await titleReviews.getByRole('link', { name: 'この作品の口コミをすべて見る（3件）' }).click();

  // 作品の口コミの一覧: 3 件すべて、新しい順
  await expect(page).toHaveURL(`${getTitleUrl(title.slug)}/reviews`);
  const list = page.getByTestId('review-list');
  await expect(list.getByTestId('review-excerpt')).toHaveCount(3);
  await expect(list.getByTestId('review-excerpt').first()).toContainText('終わった開催の口コミ');
  await expect(list).not.toContainText('ネタバレの本文');

  // #1 トップの新着と、新着の一覧の先頭は、いちばん新しい口コミ
  await page.goto('/');
  await expect(
    page.getByTestId('home-latest-reviews').getByTestId('review-excerpt').first()
  ).toContainText('終わった開催の口コミ');
  await page.goto('/reviews');
  await expect(page.getByTestId('review-list').getByTestId('review-excerpt').first()).toContainText(
    '終わった開催の口コミ'
  );
});

test('口コミの無い作品は「行った開催を選んで口コミを書く」へ送る', async ({ page }) => {
  const event = await data.createEvent();
  const title = await data.createTitle({ eventIds: [event.id], name: 'テスト作品 口コミなし' });
  await data.createOccurrence({
    eventId: event.id,
    verified: true,
    startsOn: jstDate(-10),
    endsOn: jstDate(20),
  });

  await page.goto(getTitleUrl(title.slug));
  const empty = page.getByTestId('title-reviews').getByTestId('reviews-empty');
  await expect(empty).toContainText('この作品の口コミはまだありません');
  await expect(
    empty.getByRole('link', { name: '行った開催を選んで口コミを書く →' })
  ).toHaveAttribute('href', `/review?q=${encodeURIComponent('テスト作品 口コミなし')}`);
  await expect(page.getByText('この作品の口コミをすべて見る')).toHaveCount(0);
});

test('一覧の ?page= が正の整数でない時と、最後のページより先は 404', async ({ page }) => {
  expect((await page.goto('/reviews?page=0'))?.status()).toBe(404);
  // PostgREST は範囲が行を超えると 416 を返す。500 にせず 404 にする
  expect((await page.goto('/reviews?page=9999'))?.status()).toBe(404);
});
