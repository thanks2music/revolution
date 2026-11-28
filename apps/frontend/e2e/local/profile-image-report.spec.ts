import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type postgres from 'postgres';

import { getOccurrenceUrl } from '../../lib/event/event-url';
import { localSql } from '../../test-support/local-supabase';
import { createTestDataScope, type TestDataScope } from '../../test-support/test-data';

/**
 * プロフィール画像の通報 (one-more-time #172)。ログインしていない閲覧者が、口コミの「…」から投稿者の画像を
 * 画像向けの理由で通報し、「受け付けました」を見る。画像が公開中でない投稿者には、画像の通報の項目を出さない。
 * 処理 (外す・問題なし) は管理アプリの E2E (apps/admin/e2e/local/reports.spec.ts)
 */
let data: TestDataScope;
let sql: postgres.Sql;

test.beforeAll(() => {
  sql = localSql();
});
test.afterAll(async () => {
  await sql.end();
});
test.beforeEach(() => {
  data = createTestDataScope();
});
test.afterEach(async () => {
  await data.cleanup();
});

test('口コミの「…」から投稿者のプロフィール画像を通報できる。画像が無ければ項目を出さない', async ({
  page,
  context,
}) => {
  await context.clearCookies();
  const { author, event, occurrence } = await data.createReview({ body: '楽しかった' });
  const url = getOccurrenceUrl(
    { id: event.id, primaryCategory: { slug: event.categorySlug } },
    occurrence.slug
  );
  const menu = () =>
    page.getByTestId('review-card').getByRole('button', { name: /口コミのメニュー/ });

  // 画像が無い投稿者: 口コミの通報だけ
  await page.goto(url);
  await menu().click();
  await expect(page.getByRole('menuitem', { name: '口コミを通報する' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'プロフィール画像を通報する' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // 画像を公開にする (ISR の作り直しを待つため、出るまで開き直す)
  const { error } = await data.admin
    .from('profiles')
    .update({
      avatar_key: `preview/profiles/${author.userId}/${randomUUID()}`,
      avatar_status: 'published',
    })
    .eq('id', author.userId);
  if (error) throw error;
  await expect(async () => {
    await page.reload();
    await menu().click();
    await expect(page.getByRole('menuitem', { name: 'プロフィール画像を通報する' })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });

  await page.getByRole('menuitem', { name: 'プロフィール画像を通報する' }).click();
  const dialog = page.getByTestId('report-dialog');
  await expect(dialog.getByText('このプロフィール画像を通報する')).toBeVisible();
  await expect(dialog.getByRole('radio')).toHaveCount(5);
  await dialog.getByRole('radio', { name: '写真の無断転載' }).click();
  await dialog.getByRole('button', { name: '通報する' }).click();
  await expect(dialog.getByText('受け付けました')).toBeVisible();
  await expect(dialog).toContainText('この画像の表示をやめます');

  const reports = await sql<{ target_type: string; reason_code: string }[]>`
    SELECT target_type, reason_code FROM public.review_reports
    WHERE target_profile_id = ${author.userId} AND status = 'open'`;
  expect(reports).toEqual([{ target_type: 'profile_image', reason_code: 'photo_reposted' }]);
});
