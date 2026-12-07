import * as Sentry from '@sentry/nextjs';
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';

import {
  deleteEventComment,
  editEventComment,
  getEventCommentViewerState,
  loadEventComments,
  postEventComment,
  reportEventComment,
  setEventCommentLike,
} from '@/actions/event-comment';
import { getCurrentMember } from '@/lib/auth/member';
import { createAdminClient } from '@/lib/supabase/admin';
import { createPublicClient } from '@/lib/supabase/public';
import { notifyAboutEventComment } from '@revolution/reviews/notifications';

jest.mock('@/lib/env', () => ({ env: {} }));
jest.mock('@/lib/auth/member', () => ({
  getCurrentMember: jest.fn(),
  memberRedirect: (reason: string) => (reason === 'unauthenticated' ? 'login' : 'onboarding'),
}));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }));
jest.mock('@/lib/supabase/public', () => ({ createPublicClient: jest.fn() }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('next/server', () => ({ after: jest.fn() }));
jest.mock('@/lib/reviews/notifier', () => ({
  getReviewNotifier: () => ({ enabled: true, notify: jest.fn() }),
}));
jest.mock('@revolution/reviews/notifications', () => ({ notifyAboutEventComment: jest.fn() }));

const cookieStore = { get: jest.fn(), set: jest.fn() };
jest.mock('next/headers', () => ({ cookies: jest.fn(async () => cookieStore) }));

const adminRpc = jest.fn();
const publicRpc = jest.fn();
/** from(table).select().eq().single() / maybeSingle() の偽物。表ごとに返す行を決める */
const rowsByTable: Record<string, unknown> = {};
/** 表ごとに読み取りのエラーを返す (single だけ) */
const errorsByTable: Record<string, unknown> = {};
function fakeFrom(table: string) {
  const builder: Record<string, unknown> = {};
  builder.select = () => builder;
  builder.eq = () => builder;
  builder.single = async () =>
    errorsByTable[table]
      ? { data: null, error: errorsByTable[table] }
      : { data: rowsByTable[table], error: null };
  builder.maybeSingle = async () => ({ data: rowsByTable[table] ?? null, error: null });
  return builder;
}

const MEMBER = { ok: true, profileId: 'profile-1' } as const;
const GUEST = { ok: false, reason: 'unauthenticated' } as const;

beforeEach(() => {
  jest.clearAllMocks();
  (createAdminClient as jest.Mock).mockReturnValue({ rpc: adminRpc, from: fakeFrom });
  (createPublicClient as jest.Mock).mockReturnValue({ rpc: publicRpc, from: fakeFrom });
  (getCurrentMember as jest.Mock).mockResolvedValue(MEMBER);
  rowsByTable.profiles = {
    display_name: 'あにめ花子',
    username: 'hanako',
    avatar_public_key: null,
    published_review_count: 0,
  };
  rowsByTable.events = { primaryCategory: { slug: 'collabo-cafe' } };
  delete errorsByTable.profiles;
  cookieStore.get.mockReturnValue(undefined);
});

const created = (overrides: Record<string, unknown> = {}) => ({
  data: [
    {
      result: 'created',
      comment_id: 5,
      retry_after_seconds: null,
      reached_daily_limit: false,
      ...overrides,
    },
  ],
  error: null,
});

async function runAfter() {
  for (const [callback] of (after as jest.Mock).mock.calls)
    await (callback as () => Promise<void>)();
}

describe('postEventComment', () => {
  it('前後の空白を落として書き、書いたコメント (本人の名前つき) を返し、企画のページを作り直す', async () => {
    adminRpc.mockResolvedValue(created());

    const result = await postEventComment({ eventId: 11, body: '  たのしみ \n' });

    expect(adminRpc).toHaveBeenCalledWith('create_event_comment', {
      p_profile_id: 'profile-1',
      p_event_id: 11,
      p_parent_id: null,
      p_body: 'たのしみ',
    });
    expect(result).toMatchObject({
      ok: true,
      comment: {
        id: 5,
        parentId: null,
        body: 'たのしみ',
        edited: false,
        likeCount: 0,
        author: { name: 'あにめ花子', username: 'hanako', hasPublicProfile: false },
      },
    });
    expect(revalidatePath).toHaveBeenCalledWith('/collabo-cafe/11');
    expect(after).not.toHaveBeenCalled();
  });

  it.each([
    ['空', ' 　\n', 'コメントを入力してください'],
    ['301 字', 'あ'.repeat(301), '300字以内にしてください'],
  ])('本文が%sなら送らない', async (_label, body, error) => {
    await expect(postEventComment({ eventId: 11, body })).resolves.toEqual({
      ok: false,
      error,
      reason: 'invalid',
    });
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it('会員でなければ、ログインへ案内する', async () => {
    (getCurrentMember as jest.Mock).mockResolvedValue(GUEST);
    await expect(postEventComment({ eventId: 11, body: 'a' })).resolves.toEqual({
      ok: false,
      error: 'ログインしてください',
      needs: 'login',
    });
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it('30 秒たっていなければ、あと何秒かを返す。1 日の上限も理由で分かる (Sentry に送らない)', async () => {
    adminRpc.mockResolvedValueOnce(
      created({ result: 'too_soon', comment_id: null, retry_after_seconds: 12 })
    );
    await expect(postEventComment({ eventId: 11, body: 'a' })).resolves.toEqual({
      ok: false,
      error: '続けて投稿できません',
      reason: 'too_soon',
      retryAfterSeconds: 12,
    });

    adminRpc.mockResolvedValueOnce(created({ result: 'daily_limit', comment_id: null }));
    await expect(postEventComment({ eventId: 11, body: 'a' })).resolves.toMatchObject({
      ok: false,
      reason: 'daily_limit',
    });
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('上限の 1 件を書いた時は、Slack で BOSS に知らせる', async () => {
    adminRpc.mockResolvedValue(created({ reached_daily_limit: true }));

    await postEventComment({ eventId: 11, body: 'a', parentId: 3 });
    await runAfter();

    const [, commentId, build] = (notifyAboutEventComment as jest.Mock).mock.calls[0];
    expect(commentId).toBe(5);
    expect(build({ commentId: 5 })).toEqual({
      type: 'event_comment_daily_limit',
      comment: { commentId: 5 },
    });
  });

  it('返信先が無い時は、見つからないと返す', async () => {
    adminRpc.mockResolvedValue(created({ result: 'not_found', comment_id: null }));
    await expect(postEventComment({ eventId: 11, body: 'a', parentId: 3 })).resolves.toMatchObject({
      ok: false,
      reason: 'not_found',
    });
  });

  it('DB のエラーは Sentry に送り、もう一度試すよう伝える', async () => {
    adminRpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'down' } });
    await expect(postEventComment({ eventId: 11, body: 'a' })).resolves.toEqual({
      ok: false,
      error: '送れませんでした。時間をおいて、もう一度お試しください',
      reason: 'failed',
    });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('ページを作り直せなくても、書けたことは成功として返す', async () => {
    adminRpc.mockResolvedValue(created());
    (revalidatePath as jest.Mock).mockImplementationOnce(() => {
      throw new Error('revalidate failed');
    });
    await expect(postEventComment({ eventId: 11, body: 'a' })).resolves.toMatchObject({ ok: true });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('書いた後に本人の名前を読めなくても、成功として返す (送り直すと二重になるため)', async () => {
    adminRpc.mockResolvedValue(created());
    errorsByTable.profiles = { code: 'XX000', message: 'down' };
    await expect(postEventComment({ eventId: 11, body: 'a' })).resolves.toMatchObject({
      ok: true,
      comment: { id: 5, author: { name: null, username: null, hasPublicProfile: false } },
    });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });
});

describe('editEventComment / deleteEventComment', () => {
  it('直したら、整えた本文を返して企画のページを作り直す', async () => {
    adminRpc.mockResolvedValue({ data: [{ result: 'updated', event_id: 11 }], error: null });
    await expect(editEventComment(5, ' 直した ')).resolves.toEqual({ ok: true, body: '直した' });
    expect(adminRpc).toHaveBeenCalledWith('edit_event_comment', {
      p_profile_id: 'profile-1',
      p_comment_id: 5,
      p_body: '直した',
    });
    expect(revalidatePath).toHaveBeenCalledWith('/collabo-cafe/11');
  });

  it('本人のでない・非表示・消したコメントは、見つからないと返す (Sentry に送らない)', async () => {
    adminRpc.mockResolvedValue({ data: [{ result: 'not_found', event_id: null }], error: null });
    await expect(editEventComment(5, 'a')).resolves.toMatchObject({ ok: false });
    await expect(deleteEventComment(5)).resolves.toMatchObject({ ok: false });
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('消したら、企画のページを作り直す', async () => {
    adminRpc.mockResolvedValue({ data: [{ result: 'deleted', event_id: 11 }], error: null });
    await expect(deleteEventComment(5)).resolves.toEqual({ ok: true });
    expect(revalidatePath).toHaveBeenCalledWith('/collabo-cafe/11');
  });
});

describe('setEventCommentLike', () => {
  it('付け外しの結果と件数を返す。ページは作り直さない', async () => {
    adminRpc.mockResolvedValue({ data: [{ result: 'ok', like_count: 3 }], error: null });
    await expect(setEventCommentLike(5, true)).resolves.toEqual({
      ok: true,
      liked: true,
      count: 3,
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('自分のコメントには押せない。会員でなければ案内する', async () => {
    adminRpc.mockResolvedValue({ data: [{ result: 'own', like_count: null }], error: null });
    await expect(setEventCommentLike(5, true)).resolves.toEqual({
      ok: false,
      error: '自分のコメントには、いいねできません',
    });
    (getCurrentMember as jest.Mock).mockResolvedValue({ ok: false, reason: 'not_onboarded' });
    await expect(setEventCommentLike(5, true)).resolves.toMatchObject({ needs: 'onboarding' });
  });
});

describe('reportEventComment', () => {
  it('未ログインの通報は端末の cookie の乱数で送り、新しく入った通報を Slack で知らせる', async () => {
    (getCurrentMember as jest.Mock).mockResolvedValue(GUEST);
    adminRpc.mockResolvedValue({
      data: [{ result: 'accepted', auto_hidden: false, event_id: 11 }],
      error: null,
    });

    await expect(reportEventComment(5, 'spoiler')).resolves.toEqual({ ok: true });

    const deviceId = cookieStore.set.mock.calls[0][1];
    expect(adminRpc).toHaveBeenCalledWith('submit_event_comment_report', {
      p_comment_id: 5,
      p_reason_code: 'spoiler',
      p_reporter_profile_id: null,
      p_reporter_device_id: deviceId,
    });
    await runAfter();
    const [, , build] = (notifyAboutEventComment as jest.Mock).mock.calls[0];
    expect(build({ commentId: 5 })).toEqual({
      type: 'event_comment_reported',
      comment: { commentId: 5 },
      reasonCode: 'spoiler',
      autoHidden: false,
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('自動で非表示にした時は、知らせに書き、企画のページを作り直す', async () => {
    adminRpc.mockResolvedValue({
      data: [{ result: 'accepted', auto_hidden: true, event_id: 11 }],
      error: null,
    });
    await reportEventComment(5, 'abuse');
    await runAfter();
    const [, , build] = (notifyAboutEventComment as jest.Mock).mock.calls[0];
    expect(build({ commentId: 5 })).toMatchObject({ autoHidden: true });
    expect(revalidatePath).toHaveBeenCalledWith('/collabo-cafe/11');
  });

  it('重なった通報は知らせない。口コミ向けの理由・不正な ID は送らない', async () => {
    adminRpc.mockResolvedValue({
      data: [{ result: 'duplicate', auto_hidden: false, event_id: 11 }],
      error: null,
    });
    await expect(reportEventComment(5, 'abuse')).resolves.toEqual({ ok: true });
    expect(after).not.toHaveBeenCalled();

    adminRpc.mockClear();
    await expect(reportEventComment(5, 'spoiler_unmarked')).resolves.toMatchObject({ ok: false });
    await expect(reportEventComment(-1, 'abuse')).resolves.toMatchObject({ ok: false });
    expect(adminRpc).not.toHaveBeenCalled();
  });
});

describe('読み取り', () => {
  it('閲覧者の状態: 会員でなければ案内の先だけ、会員なら いいね・自分の物・自分の非表示の本文', async () => {
    (getCurrentMember as jest.Mock).mockResolvedValueOnce(GUEST);
    await expect(getEventCommentViewerState(11)).resolves.toEqual({
      viewer: 'login',
      liked: [],
      own: [],
      ownHidden: [],
    });

    adminRpc.mockResolvedValue({
      data: [
        {
          comment_id: 1,
          parent_id: null,
          liked: true,
          own: false,
          hidden: false,
          hidden_body: null,
          created_at: 't1',
        },
        {
          comment_id: 2,
          parent_id: 1,
          liked: false,
          own: true,
          hidden: true,
          hidden_body: '非表示',
          created_at: 't2',
        },
      ],
      error: null,
    });
    await expect(getEventCommentViewerState(11)).resolves.toEqual({
      viewer: 'member',
      liked: [1],
      own: [2],
      ownHidden: [{ id: 2, parentId: 1, body: '非表示', createdAt: 't2' }],
    });
  });

  it('一覧の続きは並べ方を確かめてから、公開のクライアントで読む', async () => {
    await expect(loadEventComments(11, 'popular', 0)).resolves.toMatchObject({ ok: false });
    // DB の integer に収まらない件数は、DB に送らずに断る (Sentry に送らない)
    await expect(loadEventComments(11, 'new', 3_000_000_000)).resolves.toMatchObject({ ok: false });
    expect(publicRpc).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();

    publicRpc.mockResolvedValue({ data: [], error: null });
    // 最後のページの先: 件数は読み飛ばした数 (0 にしない)
    await expect(loadEventComments(11, 'likes', 10)).resolves.toEqual({
      ok: true,
      data: { comments: [], total: 10 },
    });
    expect(publicRpc).toHaveBeenCalledWith('list_event_comments', {
      p_event_id: 11,
      p_sort: 'likes',
      p_limit: 10,
      p_offset: 10,
    });
  });
});
