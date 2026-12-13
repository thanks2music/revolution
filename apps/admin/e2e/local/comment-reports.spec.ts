import { randomUUID } from 'node:crypto';

import { expect, test, type BrowserContext } from '@playwright/test';
import type postgres from 'postgres';

import { localSql } from '../../../frontend/test-support/local-supabase';
import { sessionCookiesFor } from '../../../frontend/test-support/member-session';
import {
  createTestDataScope,
  type TestDataScope,
  type TestMember,
} from '../../../frontend/test-support/test-data';

/**
 * 企画のコメントの通報の処理 (migration 0038、Figma ⑪)。通報は公開サイトのサーバーと同じく service role の
 * submit_event_comment_report で作り、管理アプリの一覧 → 詳細 → 処理を画面で通す。
 * DB の関数の細かい場合分けは結合テスト (apps/frontend/__tests__/integration/event-comment-reports.test.ts)
 */

let data: TestDataScope;
let sql: postgres.Sql;
let eventIds: number[];

test.beforeAll(() => {
  sql = localSql();
});
test.afterAll(async () => {
  await sql.end();
});
test.beforeEach(() => {
  data = createTestDataScope();
  eventIds = [];
});
test.afterEach(async () => {
  // コメントは企画と会員を restrict で参照するので、先に消す (通報は cascade)
  if (eventIds.length > 0)
    await sql`DELETE FROM public.event_comments WHERE event_id = ANY(${eventIds})`;
  await data.cleanup();
});

async function signIn(context: BrowserContext, member: TestMember, baseURL: string) {
  const { hostname } = new URL(baseURL);
  await context.addCookies(
    (await sessionCookiesFor(member)).map(({ name, value }) => ({
      name,
      value,
      domain: hostname,
      path: '/',
      sameSite: 'Lax' as const,
    }))
  );
}

/** 企画にコメントを 1 件書き、通報する (会員の通報は reporters、未ログインの通報は anonymous の数) */
async function reportedComment(
  body: string,
  {
    reporters = 0,
    anonymous = 0,
    reason = 'spam',
  }: { reporters?: number; anonymous?: number; reason?: string }
) {
  const event = await data.createEvent();
  eventIds.push(event.id);
  const author = await data.createMember();
  const { data: rows, error } = await data.admin.rpc('create_event_comment', {
    p_profile_id: author.userId,
    p_event_id: event.id,
    p_parent_id: null,
    p_body: body,
  });
  if (error) throw error;
  const commentId = (rows as Array<{ comment_id: number }>)[0].comment_id;
  const members = await Promise.all(Array.from({ length: reporters }, () => data.createMember()));
  const reports = [
    ...members.map(member => ({
      p_reporter_profile_id: member.userId,
      p_reporter_device_id: null,
    })),
    ...Array.from({ length: anonymous }, () => ({
      p_reporter_profile_id: null,
      p_reporter_device_id: randomUUID(),
    })),
  ];
  for (const reporter of reports) {
    const { error: reportError } = await data.admin.rpc('submit_event_comment_report', {
      p_comment_id: commentId,
      p_reason_code: reason,
      ...reporter,
    });
    if (reportError) throw reportError;
  }
  const [{ name: eventName, category_slug: categorySlug }] = await sql<
    { name: string; category_slug: string }[]
  >`SELECT e.name, c.slug AS category_slug FROM public.events e
    LEFT JOIN public.categories c ON c.id = e.primary_category_id WHERE e.id = ${event.id}`;
  return { commentId, author, eventId: event.id, eventName, categorySlug };
}

async function commentState(commentId: number) {
  const [row] = await sql<{ hidden_reason: string | null; open: number }[]>`
    SELECT c.hidden_reason,
      (SELECT count(*)::int FROM public.event_comment_reports r WHERE r.comment_id = c.id AND r.status = 'open') AS open
    FROM public.event_comments c WHERE c.id = ${commentId}`;
  return row;
}

test('通報された公開中のコメントを、通報の時の本文と今の本文を見て非表示にする', async ({
  page,
  context,
  baseURL,
}) => {
  const { commentId, author, eventId, eventName, categorySlug } = await reportedComment(
    '缶バッジの交換相手を探してます。DM ください',
    { reporters: 1, anonymous: 1, reason: 'resale' }
  );
  // 通報の後に本人が直す
  const { error } = await data.admin.rpc('edit_event_comment', {
    p_profile_id: author.userId,
    p_comment_id: commentId,
    p_body: '当日 11 時ごろ行きます',
  });
  if (error) throw error;
  const boss = await data.createMember({ admin: true });
  await signIn(context, boss, baseURL!);

  await page.goto('/reports');
  const row = page.getByRole('link').filter({ hasText: eventName });
  await expect(row).toContainText('コメントの通報 2 件');
  await expect(row).toContainText('グッズの譲渡・転売の呼びかけ（2）');
  await expect(row).toContainText('さんのコメント');
  await row.click();

  await expect(page).toHaveURL(new RegExp(`/reports/comments/${commentId}$`));
  const detail = page.getByRole('region', { name: 'コメントの通報' });
  await expect(detail).toContainText('通報の時の本文');
  await expect(detail).toContainText('缶バッジの交換相手を探してます。DM ください');
  await expect(detail).toContainText('今の本文 (通報の後に直しました');
  await expect(detail).toContainText('当日 11 時ごろ行きます');
  await expect(
    detail.getByRole('link', { name: `${eventName} のコメント欄で見る ›` })
  ).toHaveAttribute('href', `http://site.test/${categorySlug}/${eventId}#comments`);

  await detail.getByRole('button', { name: '非表示にする' }).click();
  await expect(page).toHaveURL(/\/reports\?notice=comment_hidden/);
  await expect(page.getByRole('status')).toContainText('さんのコメントを非表示にしました');
  await expect(page.getByRole('link').filter({ hasText: eventName })).toHaveCount(0);
  expect(await commentState(commentId)).toEqual({ hidden_reason: 'boss', open: 0 });
});

test('会員 3 人の通報で自動で非表示になったコメントを、公開に戻す', async ({
  page,
  context,
  baseURL,
}) => {
  const { commentId, eventName } = await reportedComment('レジのスタッフの対応がひどい', {
    reporters: 3,
    reason: 'abuse',
  });
  expect((await commentState(commentId)).hidden_reason).toBe('auto');
  const boss = await data.createMember({ admin: true });
  await signIn(context, boss, baseURL!);

  await page.goto('/reports');
  const row = page.getByRole('link').filter({ hasText: eventName });
  await expect(row).toContainText('自動で非表示 ・ 通報 3 件');
  await row.click();

  const detail = page.getByRole('region', { name: 'コメントの通報' });
  await expect(detail).toContainText('非表示中');
  await expect(detail).not.toContainText('今の本文');
  await expect(detail.getByRole('button', { name: '非表示のままにする' })).toBeVisible();
  await detail.getByRole('button', { name: '公開に戻す' }).click();

  await expect(page).toHaveURL(/\/reports\?notice=comment_restored/);
  await expect(page.getByRole('status')).toContainText('さんのコメントを公開に戻しました');
  expect(await commentState(commentId)).toEqual({ hidden_reason: null, open: 0 });
});
