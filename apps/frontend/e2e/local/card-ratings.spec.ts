import { expect, test } from '@playwright/test';

import { getEventUrl, getOccurrenceUrl } from '../../lib/event/event-url';
import { getVenueUrl } from '../../lib/venue/venue-url';
import { createTestDataScope, jstDate, type TestDataScope } from '../../test-support/test-data';

/**
 * カードの評価の欄と、会場のページの入り方 (one-more-time #173、要件 §12)。公開中の口コミと写真は
 * service role で直接作る (投稿と審査は review-submit.spec.ts が通す)。
 */
let data: TestDataScope;

test.beforeEach(() => {
  data = createTestDataScope();
});

test.afterEach(async () => {
  await data.cleanup();
});

/** 公開中の口コミを作る (それぞれ別の会員)。写真は公開にする前に付ける (写真を足すと審査中に戻るため) */
async function publish(
  occurrenceId: number,
  fields: { rating: number; visited_on: string; attendance?: string; has_spoiler?: boolean },
  photos = 0
) {
  const author = await data.createMember();
  const { data: row, error } = await data.admin
    .from('reviews')
    .insert({
      occurrence_id: occurrenceId,
      user_id: author.userId,
      status: 'pending',
      body: '楽しかった',
      submitted_at: new Date().toISOString(),
      ...fields,
    })
    .select('id')
    .single();
  if (error) throw error;
  for (let n = 0; n < photos; n++) {
    const { error: photoError } = await data.admin.from('review_images').insert({
      review_id: row.id,
      object_key: `preview/reviews/${row.id}/photo-${n}-${crypto.randomUUID()}`,
      width: 800,
      height: 600,
      variant_widths: [320],
    });
    if (photoError) throw photoError;
  }
  const { error: statusError } = await data.admin
    .from('reviews')
    .update({ status: 'published' })
    .eq('id', row.id);
  if (statusError) throw statusError;
}

test('企画と会場のカードに、開催の状態ごとの評価の欄を出す', async ({ page }) => {
  const event = await data.createEvent();
  const venue = await data.createVenue();
  const ref = { id: event.id, primaryCategory: { slug: event.categorySlug } };
  const occurrence = (input: { startsOn: string; endsOn: string }) =>
    data.createOccurrence({ eventId: event.id, verified: true, venueId: venue.id, ...input });

  const ongoing = await occurrence({ startsOn: jstDate(-10), endsOn: jstDate(20) });
  await publish(ongoing.id, { rating: 5, visited_on: jstDate(-1), attendance: 'walk_in' });
  await publish(ongoing.id, { rating: 4, visited_on: jstDate(-1), attendance: 'walk_in' });
  const ended = await occurrence({ startsOn: jstDate(-40), endsOn: jstDate(-20) });
  await publish(ended.id, { rating: 3, visited_on: jstDate(-25), attendance: 'reservation' }, 2);
  // ネタバレの口コミの写真は数えない (星は平均に入る)
  await publish(ended.id, { rating: 5, visited_on: jstDate(-25), has_spoiler: true }, 1);
  const noReviews = await occurrence({ startsOn: jstDate(-5), endsOn: jstDate(5) });
  const scheduled = await occurrence({ startsOn: jstDate(10), endsOn: jstDate(30) });

  const card = (slug: string) => page.locator(`a[href="${getOccurrenceUrl(ref, slug)}"]`);

  for (const path of [getEventUrl(ref), getVenueUrl(venue.slug)]) {
    await page.goto(path);
    await expect(card(ongoing.slug).getByTestId('card-rating')).toHaveText(/4\.5\s*\(2\)/);
    await expect(card(ongoing.slug).getByTestId('card-rating')).not.toContainText('写真');
    await expect(card(ended.slug).getByTestId('card-rating')).toHaveText(
      /4\.0\s*\(2\)\s*・ 写真2枚/
    );
    await expect(card(noReviews.slug).getByTestId('card-rating')).toHaveText('口コミ 0件');
    await expect(card(scheduled.slug)).toBeVisible();
    await expect(card(scheduled.slug).getByTestId('card-rating')).toHaveCount(0);
  }

  // 会場のページ: 開催ごとの、いちばん多い入り方 (会場をまたいでまとめない)
  const attendance = page.getByTestId('venue-attendance');
  await expect(attendance).toContainText('並ばずそのまま入った（100%）');
  await expect(attendance).toContainText('2人');
  await expect(attendance).toContainText('事前予約して入った（100%）');
});
