import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { sessionCookiesFor } from '../../test-support/member-session';
import {
  createTestDataScope,
  type TestDataScope,
  type TestMember,
} from '../../test-support/test-data';

/**
 * ヘッダーのログインの入口とメニュー (Figma の SP/Header・PC/Header「ログイン=前 / 済み / 読み込み中」)。
 * SP: ログイン前は南京錠の「ログイン」、ログイン済みは ≡ のメニュー (ログアウトあり)。
 * PC: ログイン前は角丸の「ログイン」、ログイン済みはナビにマイページと「⋯」のメニュー。
 * どちらもログイン状態を取るまでは同じ大きさのスケルトン。
 */
test.use({ viewport: { width: 390, height: 844 } });

const header = (page: Page) => page.getByRole('banner');
const loginLink = (page: Page) => header(page).getByRole('link', { name: 'ログイン', exact: true });
const menuButton = (page: Page) => header(page).getByLabel('メニューを開閉');

test.describe('ログインしていない時', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('≡ の代わりに南京錠の「ログイン」を出し、今のページを戻り先にしてログインへ送る', async ({
    page,
  }) => {
    await page.goto('/articles');

    await expect(loginLink(page)).toBeVisible();
    await expect(loginLink(page)).toHaveAttribute('href', '/login?next=%2Farticles');
    await expect(menuButton(page)).toHaveCount(0);

    await loginLink(page).click();
    await expect(page).toHaveURL(/\/login\?next=%2Farticles$/);
  });

  test('検索の結果から押すと、検索の語も戻り先に入れる', async ({ page }) => {
    await page.goto('/search?q=test');

    await expect(loginLink(page)).toHaveAttribute('href', '/login?next=%2Fsearch%3Fq%3Dtest');
  });

  test('ログイン状態を取るまでは、ログインの欄をスケルトンにする', async ({ page }) => {
    // ログイン状態を取る Server Action (POST に Next-Action のヘッダー) を遅らせる
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    await page.route('**/*', async route => {
      if (route.request().method() === 'POST' && route.request().headers()['next-action']) {
        await held;
      }
      await route.continue();
    });

    await page.goto('/articles');
    // 見えている物だけ (SP の欄。PC の欄のスケルトンは md 以上でしか出ない)
    const skeleton = header(page).locator('[data-slot="skeleton"]:visible');
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    await expect(loginLink(page)).toHaveCount(0);

    release();
    await expect(loginLink(page)).toBeVisible();
    await expect(skeleton).toHaveCount(0);
  });
});

test.describe('ログイン済みの時', () => {
  test('≡ のメニューに Figma の項目を出し、準備中の項目は押せない', async ({ page }) => {
    await page.goto('/articles');

    await expect(menuButton(page)).toBeVisible();
    await expect(loginLink(page)).toHaveCount(0);
    await menuButton(page).click();

    const menu = page.getByRole('navigation', { name: 'グローバルナビゲーション (モバイル)' });
    for (const [name, href] of [
      ['作品で探す', '/titles'],
      ['エリアで探す', '/areas'],
      ['企画で探す', '/events'],
      ['新着記事', '/articles'],
      ['口コミを書く', '/review'],
      ['自分の口コミ', '/mypage#own-reviews'],
      ['アカウント管理', '/mypage#account'],
    ]) {
      await expect(menu.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
    }
    await expect(menu.getByText('2 段階認証 (準備中)')).toBeVisible();
    await expect(menu.getByRole('link', { name: /2 段階認証/ })).toHaveCount(0);
    await expect(menu.getByRole('button', { name: 'ログアウト' })).toBeVisible();
  });
});

test.describe('メニューからログアウトする', () => {
  // ログアウトはセッションを消すので、共有の会員ではなく自分専用の会員を使う
  let data: TestDataScope;
  test.beforeEach(() => {
    data = createTestDataScope();
  });
  test.afterEach(async () => {
    await data.cleanup();
  });

  test('ログアウトすると今のページに残り、右上が「ログイン」に戻る', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, await data.createMember(), baseURL!);
    await page.goto('/articles');

    await menuButton(page).click();
    await page.getByRole('button', { name: 'ログアウト' }).click();

    await expect(loginLink(page)).toBeVisible();
    await expect(page).toHaveURL(/\/articles$/);
  });

  test('会員だけのページでログアウトすると、ログインへ送られる', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, await data.createMember(), baseURL!);
    await page.goto('/mypage');
    await expect(page.getByRole('heading', { name: 'マイページ' })).toBeVisible();

    await menuButton(page).click();
    await page
      .getByRole('navigation', { name: 'グローバルナビゲーション (モバイル)' })
      .getByRole('button', { name: 'ログアウト' })
      .click();

    await expect(page).toHaveURL(/\/login/);
  });

  test('ログアウトの通信に失敗したら、メニューの中に失敗を出し、ログインしたままにする', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, await data.createMember(), baseURL!);
    await page.goto('/articles');
    await menuButton(page).click();

    // ログイン状態を取り終えた後の Server Action (ここではログアウト) を落とす
    await page.route('**/*', route =>
      route.request().method() === 'POST' && route.request().headers()['next-action']
        ? route.abort()
        : route.continue()
    );
    const menu = page.getByRole('navigation', { name: 'グローバルナビゲーション (モバイル)' });
    await menu.getByRole('button', { name: 'ログアウト' }).click();

    await expect(menu.getByRole('alert')).toHaveText('ログアウトに失敗しました');
    await expect(page).toHaveURL(/\/articles$/);
    await expect(menuButton(page)).toBeVisible();
  });
});

test.describe('ページを移った時', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('ログイン状態を取り直さず、右上がスケルトンに戻らない', async ({ page }) => {
    await page.goto('/titles');
    await expect(loginLink(page)).toBeVisible();

    // 下のタブで、別のページへクライアントの中で移る (左下の「探す」は開発サーバーの表示が重なるので「記事」)
    await page
      .getByRole('navigation', { name: 'モバイルナビゲーション' })
      .getByRole('link', { name: '記事' })
      .click();
    await expect(page).toHaveURL(/\/articles$/);

    // 待たずに数える (取り直していれば、この時点ではスケルトンが出ている)
    expect(await header(page).locator('[data-slot="skeleton"]').count()).toBe(0);
    await expect(loginLink(page)).toHaveAttribute('href', '/login?next=%2Farticles');
  });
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

test.describe('PC のヘッダー', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.describe('ログインしていない時', () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test('右端は角丸の「ログイン」で、ナビにマイページは出さない。探す ▾ は乗せると開く', async ({
      page,
    }) => {
      await page.goto('/articles');

      await expect(loginLink(page)).toHaveAttribute('href', '/login?next=%2Farticles');
      const nav = header(page).getByRole('navigation', { name: 'グローバルナビゲーション' });
      await expect(nav.getByRole('link', { name: '新着記事' })).toHaveAttribute(
        'href',
        '/articles'
      );
      await expect(nav.getByRole('link', { name: '口コミを書く' })).toHaveAttribute(
        'href',
        '/review'
      );
      await expect(nav.getByRole('link', { name: 'マイページ' })).toHaveCount(0);

      await nav.getByRole('button', { name: '探す' }).hover();
      for (const [name, href] of [
        ['作品で探す', '/titles'],
        ['エリアで探す', '/areas'],
        ['企画で探す', '/events'],
      ]) {
        await expect(page.getByRole('menuitem', { name })).toHaveAttribute('href', href);
      }
    });
  });

  test('ログイン済みは、ナビにマイページ、右端に「⋯」のメニュー (ログアウトあり) を出す', async ({
    page,
  }) => {
    await page.goto('/articles');

    const nav = header(page).getByRole('navigation', { name: 'グローバルナビゲーション' });
    await expect(nav.getByRole('link', { name: 'マイページ' })).toHaveAttribute('href', '/mypage');
    await expect(loginLink(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'アカウントのメニュー' }).click();
    await expect(page.getByRole('menuitem', { name: '自分の口コミ' })).toHaveAttribute(
      'href',
      '/mypage#own-reviews'
    );
    await expect(page.getByRole('menuitem', { name: 'アカウント管理' })).toHaveAttribute(
      'href',
      '/mypage#account'
    );
    await expect(page.getByRole('menuitem', { name: '2 段階認証 (準備中)' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    await expect(page.getByRole('menuitem', { name: 'ログアウト' })).toBeVisible();
  });

  test.describe('「⋯」からログアウトする', () => {
    let data: TestDataScope;
    test.beforeEach(() => {
      data = createTestDataScope();
    });
    test.afterEach(async () => {
      await data.cleanup();
    });

    test('通信に失敗したら、項目の中に失敗を出して読み上げにも知らせ、開き直すと消える', async ({
      page,
      context,
      baseURL,
    }) => {
      await signIn(context, await data.createMember(), baseURL!);
      await page.goto('/articles');
      await page.getByRole('button', { name: 'アカウントのメニュー' }).click();

      await page.route('**/*', route =>
        route.request().method() === 'POST' && route.request().headers()['next-action']
          ? route.abort()
          : route.continue()
      );
      await page.getByRole('menuitem', { name: 'ログアウト' }).click();

      await expect(page.getByRole('menuitem', { name: /ログアウトに失敗しました/ })).toBeVisible();
      // 項目にフォーカスがあっても赤 (--status-cancelled #b4382f) のまま
      await expect(
        page
          .getByRole('menuitem', { name: /ログアウトに失敗しました/ })
          .getByText('ログアウトに失敗しました')
      ).toHaveCSS('color', 'rgb(180, 56, 47)');
      await expect(
        page.getByRole('alert').filter({ hasText: 'ログアウトに失敗しました' })
      ).toHaveCount(1);

      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'アカウントのメニュー' }).click();
      await expect(page.getByRole('menuitem', { name: 'ログアウト', exact: true })).toBeVisible();
    });
  });
});
