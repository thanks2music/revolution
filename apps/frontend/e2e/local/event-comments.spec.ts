import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type postgres from 'postgres';

import { getEventUrl } from '../../lib/event/event-url';
import { localSql } from '../../test-support/local-supabase';
import { sessionCookiesFor } from '../../test-support/member-session';
import {
  createTestDataScope,
  type TestDataScope,
  type TestMember,
} from '../../test-support/test-data';

/**
 * 企画のコメント (PR2b)。会員が企画のページで書く・返信する・いいねする・直す・消すまでを通し、
 * 別の会員 3 人の通報で自動で非表示になった後の見え方 (本人・未ログイン・マイページ) を確かめる。
 *
 * 書いた本人の続けての投稿は 30 秒あける決まりなので、書いた後にローカルの DB で時刻を前へずらす。
 * コメントは企画と会員を restrict で参照するので、後片付けでは先に消す (返信 → コメントの順)。
 * コメントを書くので、共有の会員ではなく自分専用の会員を作る (member.setup.ts の注意)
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
  if (eventIds.length > 0) {
    await sql`DELETE FROM public.event_comments WHERE event_id = ANY(${eventIds}) AND parent_id IS NOT NULL`;
    await sql`DELETE FROM public.event_comments WHERE event_id = ANY(${eventIds})`;
  }
  await data.cleanup();
});

async function signIn(context: BrowserContext, member: TestMember, baseURL: string) {
  const { hostname } = new URL(baseURL);
  const cookies = await sessionCookiesFor(member);
  await context.clearCookies();
  await context.addCookies(
    cookies.map(({ name, value }) => ({
      name,
      value,
      domain: hostname,
      path: '/',
      sameSite: 'Lax' as const,
    }))
  );
}

/** 続けて書けるよう、その会員のコメントの時刻を 1 分前へずらす */
async function backdate(member: TestMember) {
  await sql`UPDATE public.event_comments
    SET created_at = created_at - interval '1 minute' WHERE profile_id = ${member.userId}`;
}

function commentWith(page: Page, text: string) {
  return page.getByTestId('event-comment').filter({ hasText: text });
}

test('書く・返信・いいね・直す・消すができ、会員 3 人の通報で本人にだけ見えるようになる', async ({
  page,
  context,
  baseURL,
}) => {
  test.slow();
  const event = await data.createEvent();
  eventIds.push(event.id);
  const path = getEventUrl({ id: event.id, primaryCategory: { slug: event.categorySlug } });
  const [writer, other, ...reporters] = await Promise.all([
    data.createMember(),
    data.createMember(),
    data.createMember(),
    data.createMember(),
    data.createMember(),
  ]);

  // 別の会員のコメントを 1 件置いておく (いいねと返信の相手)
  const { error } = await data.admin.rpc('create_event_comment', {
    p_profile_id: other.userId,
    p_event_id: event.id,
    p_parent_id: null,
    p_body: '平日の昼なら空いていそうですか？',
  });
  if (error) throw error;

  // --- 書く ---
  await signIn(context, writer, baseURL!);
  await page.goto(path);
  const section = page.getByTestId('event-comments');
  await expect(section.getByTestId('event-comments-count')).toHaveText('1件');
  await section.getByRole('textbox', { name: 'コメント' }).fill('グッズの種類が多くて楽しめました');
  await section.getByRole('button', { name: '投稿する' }).click();
  const mine = commentWith(page, 'グッズの種類が多くて楽しめました');
  await expect(mine).toBeVisible();
  await expect(section.getByTestId('event-comments-count')).toHaveText('2件');
  await backdate(writer);

  // --- いいね (相手のコメント) ---
  const theirs = commentWith(page, '平日の昼なら空いていそうですか？');
  await theirs.getByRole('button', { name: 'いいね 0件' }).click();
  await expect(theirs.getByRole('button', { name: 'いいね 1件' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  // 自分のコメントには、いいねのボタンが無い
  await expect(mine.getByRole('button', { name: /いいね/ })).toHaveCount(0);

  // --- 返信 ---
  await theirs.getByRole('button', { name: '返信' }).click();
  await page
    .getByRole('textbox', { name: `${other.username}さんへの返信` })
    .fill('平日の昼は並ばずに入れました');
  await page.getByRole('button', { name: '返信する', exact: true }).click();
  const reply = commentWith(page, '平日の昼は並ばずに入れました');
  await expect(reply).toBeVisible();
  await expect(section.getByTestId('event-comments-count')).toHaveText('3件');

  // --- 直す ---
  await mine.getByRole('button', { name: '自分のコメントのメニュー' }).click();
  await page.getByRole('menuitem', { name: '編集' }).click();
  await page
    .getByRole('textbox', { name: 'コメントの編集' })
    .fill('グッズの種類が多くて楽しめました！');
  await page.getByRole('button', { name: '保存する' }).click();
  const edited = commentWith(page, 'グッズの種類が多くて楽しめました！');
  await expect(edited.getByText('編集済み')).toBeVisible();

  // --- 消す (返信) ---
  await reply.getByRole('button', { name: '自分のコメントのメニュー' }).click();
  await page.getByRole('menuitem', { name: '削除' }).click();
  await page
    .getByRole('group', { name: 'コメントの削除' })
    .getByRole('button', { name: '削除する' })
    .click();
  await expect(reply).toHaveCount(0);
  await expect(section.getByTestId('event-comments-count')).toHaveText('2件');

  // 読み直しても、書いた・直した・消した結果のまま
  await page.reload();
  await expect(commentWith(page, 'グッズの種類が多くて楽しめました！')).toBeVisible();
  await expect(commentWith(page, '平日の昼は並ばずに入れました')).toHaveCount(0);
  const likes = await sql<{ like_count: number }[]>`
    SELECT like_count FROM public.event_comments
    WHERE event_id = ${event.id} AND profile_id = ${other.userId}`;
  expect(likes[0].like_count).toBe(1);

  // --- 別の会員 3 人が通報する ---
  for (const reporter of reporters) {
    await signIn(context, reporter, baseURL!);
    await page.goto(path);
    const target = commentWith(page, 'グッズの種類が多くて楽しめました！');
    await target
      .getByRole('button', { name: `${writer.username}さんのコメントのメニュー` })
      .click();
    await page.getByRole('menuitem', { name: '通報する' }).click();
    const dialog = page.getByTestId('report-dialog');
    await dialog.getByRole('radio', { name: '宣伝・スパム・企画と無関係' }).click();
    await dialog.getByRole('button', { name: '通報する' }).click();
    await expect(dialog.getByText('受け付けました')).toBeVisible();
  }
  const reports = await sql<{ reporter_profile_id: string | null }[]>`
    SELECT r.reporter_profile_id FROM public.event_comment_reports r
    JOIN public.event_comments c ON c.id = r.comment_id WHERE c.event_id = ${event.id}`;
  expect(reports.map(r => r.reporter_profile_id).sort()).toEqual(
    reporters.map(r => r.userId).sort()
  );
  const hidden = await sql<{ hidden_reason: string | null }[]>`
    SELECT hidden_reason FROM public.event_comments
    WHERE event_id = ${event.id} AND profile_id = ${writer.userId} AND parent_id IS NULL`;
  expect(hidden[0].hidden_reason).toBe('auto');

  // 未ログインの閲覧者には見えず、件数からも外れる
  await context.clearCookies();
  await page.goto(path);
  await expect(section.getByTestId('event-comments-count')).toHaveText('1件');
  await expect(commentWith(page, 'グッズの種類が多くて楽しめました！')).toHaveCount(0);

  // 本人には、非表示の印つきで見え、消すことだけができる
  await signIn(context, writer, baseURL!);
  await page.goto(path);
  const own = page.getByTestId('event-comment-hidden-own');
  await expect(own).toContainText('このコメントは非表示になっています');
  await expect(own).toContainText('グッズの種類が多くて楽しめました！');
  await own.getByRole('button', { name: '自分のコメントのメニュー' }).click();
  await expect(page.getByRole('menuitem', { name: '削除' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '編集' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // マイページの「自分のコメント」にも、非表示の印つきで出る
  await page.goto('/mypage');
  const item = page.getByTestId('own-comment-item');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('非表示');
  await expect(item).toContainText('グッズの種類が多くて楽しめました！');
});

test('並べ替えに失敗した時は、「もう一度読み込む」で選んだ並びを読み直す', async ({ page }) => {
  const event = await data.createEvent();
  eventIds.push(event.id);
  const path = getEventUrl({ id: event.id, primaryCategory: { slug: event.categorySlug } });
  const member = await data.createMember();
  const { error } = await data.admin.rpc('create_event_comment', {
    p_profile_id: member.userId,
    p_event_id: event.id,
    p_parent_id: null,
    p_body: 'いいねが多い順でも読めるか',
  });
  if (error) throw error;

  await page.goto(path);
  // 閲覧者の状態 (Server Action) を読み終えてから、次の Server Action を 1 回だけ落とす
  await page.waitForLoadState('networkidle');
  const section = page.getByTestId('event-comments');
  let failNext = true;
  await page.route(
    url => url.pathname === path,
    async route => {
      const request = route.request();
      if (failNext && request.method() === 'POST' && request.headers()['next-action']) {
        failNext = false;
        await route.abort();
        return;
      }
      await route.continue();
    }
  );

  const likes = section.getByRole('button', { name: 'いいねが多い順' });
  await likes.click();
  const retry = section.getByRole('button', { name: 'もう一度読み込む' });
  await expect(retry).toBeVisible();
  await expect(likes).toHaveAttribute('aria-pressed', 'false');

  await retry.click();
  await expect(likes).toHaveAttribute('aria-pressed', 'true');
  await expect(retry).toBeHidden();
  await expect(commentWith(page, 'いいねが多い順でも読めるか')).toBeVisible();
});

test('コメントを全部消すと、読み直さなくても空の案内が出る (返信が残る間は出さない)', async ({
  page,
  context,
  baseURL,
}) => {
  const event = await data.createEvent();
  eventIds.push(event.id);
  const path = getEventUrl({ id: event.id, primaryCategory: { slug: event.categorySlug } });
  const member = await data.createMember();
  const empty = page.getByText('まだコメントはありません');

  // 読み込んだ一覧のコメント: 本文を消し、返信も消すと、一覧に何も残らない
  const { data: listed, error } = await data.admin.rpc('create_event_comment', {
    p_profile_id: member.userId,
    p_event_id: event.id,
    p_parent_id: null,
    p_body: '一覧から読んだコメント',
  });
  if (error) throw error;
  await sql`UPDATE public.event_comments
    SET created_at = created_at - interval '1 minute' WHERE profile_id = ${member.userId}`;
  const { error: replyError } = await data.admin.rpc('create_event_comment', {
    p_profile_id: member.userId,
    p_event_id: event.id,
    p_parent_id: (listed as Array<{ comment_id: number }>)[0].comment_id,
    p_body: '一覧から読んだ返信',
  });
  if (replyError) throw replyError;
  await backdate(member);

  await signIn(context, member, baseURL!);
  await page.goto(path);
  const section = page.getByTestId('event-comments');
  await deleteComment(page, '一覧から読んだコメント');
  await expect(section.getByText('このコメントは削除されました')).toBeVisible();
  await expect(empty).toHaveCount(0);
  await deleteComment(page, '一覧から読んだ返信');
  await expect(section.getByText('このコメントは削除されました')).toHaveCount(0);
  await expect(empty).toBeVisible();

  // この画面で書いたコメント: 返信が残る間は空の案内を出さず、返信も消すと出す
  await section.getByRole('textbox', { name: 'コメント' }).fill('この画面で書いたコメント');
  await section.getByRole('button', { name: '投稿する' }).click();
  const written = commentWith(page, 'この画面で書いたコメント');
  await expect(written).toBeVisible();
  await backdate(member);
  await written.getByRole('button', { name: '返信' }).click();
  await page
    .getByRole('textbox', { name: `${member.username}さんへの返信` })
    .fill('この画面で書いた返信');
  await page.getByRole('button', { name: '返信する', exact: true }).click();
  await expect(commentWith(page, 'この画面で書いた返信')).toBeVisible();

  await deleteComment(page, 'この画面で書いたコメント');
  await expect(section.getByText('このコメントは削除されました')).toBeVisible();
  await expect(empty).toHaveCount(0);
  await deleteComment(page, 'この画面で書いた返信');
  await expect(empty).toBeVisible();
  await expect(section.getByTestId('event-comments-count')).toHaveText('0件');
});

async function deleteComment(page: Page, text: string) {
  const target = commentWith(page, text);
  await target.getByRole('button', { name: '自分のコメントのメニュー' }).first().click();
  await page.getByRole('menuitem', { name: '削除' }).click();
  await page
    .getByRole('group', { name: 'コメントの削除' })
    .getByRole('button', { name: '削除する' })
    .click();
  await expect(target).toHaveCount(0);
}
