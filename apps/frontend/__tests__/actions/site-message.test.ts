/**
 * @jest-environment node
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as Sentry from '@sentry/nextjs';

/**
 * お問い合わせ・ご要望の Server Action (one-more-time #288)。DB・Turnstile・Slack は差し替え、
 * 守りの順 (隠し欄 → 入力 → Turnstile → 回数) と、保存する値・通知の宛先を確かめる。
 * 表と関数そのものは結合テスト (__tests__/integration/site-messages.test.ts) が本物の Postgres で確かめる
 */
const mockRpc =
  jest.fn<
    (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>
  >();
const mockVerify =
  jest.fn<(token: string | null | undefined, ip: string | null) => Promise<unknown>>();
const mockNotifySlack = jest.fn<(destination: string, message: unknown) => Promise<boolean>>();
const mockGetCurrentMember = jest.fn<() => Promise<unknown>>();
let mockRequestHeaders = new Headers();
let mockAfterCallbacks: (() => unknown)[] = [];

jest.mock('server-only', () => ({}));
jest.mock('next/headers', () => ({ headers: async () => mockRequestHeaders }));
jest.mock('next/server', () => ({
  after: (callback: () => unknown) => mockAfterCallbacks.push(callback),
}));
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: mockRpc }) }));
jest.mock('@/lib/auth/member', () => ({ getCurrentMember: () => mockGetCurrentMember() }));
jest.mock('@/lib/site-messages/turnstile', () => ({
  ...jest.requireActual<typeof import('@/lib/site-messages/turnstile')>(
    '@/lib/site-messages/turnstile'
  ),
  verifyTurnstileToken: (token: string, ip: string | null) => mockVerify(token, ip),
}));
jest.mock('@revolution/reviews/notify-slack', () => ({
  notifySlack: (destination: string, message: unknown) => mockNotifySlack(destination, message),
}));

// SWC は `@jest/globals` の jest.mock を import より前に持ち上げないので、差し替えた後に読む
let submitContactMessage: typeof import('@/actions/site-message').submitContactMessage;
let submitFeedbackMessage: typeof import('@/actions/site-message').submitFeedbackMessage;
beforeAll(async () => {
  ({ submitContactMessage, submitFeedbackMessage } = await import('@/actions/site-message'));
});

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const contact = {
  category: 'account',
  email: 'taro@example.com',
  url: '',
  body: 'ログインできません',
  hp_check: '',
  'cf-turnstile-response': 'token',
};

beforeEach(() => {
  process.env.SITE_MESSAGE_IP_HASH_KEY = 'k'.repeat(32);
  mockRequestHeaders = new Headers({
    'x-real-ip': '203.0.113.1',
    'user-agent': 'Mozilla/5.0 (iPhone)',
  });
  mockAfterCallbacks = [];
  mockRpc.mockResolvedValue({ data: 'accepted', error: null });
  mockVerify.mockResolvedValue({ ok: true });
  mockNotifySlack.mockResolvedValue(true);
  mockGetCurrentMember.mockResolvedValue({ ok: false, reason: 'unauthenticated' });
});
afterEach(() => {
  jest.clearAllMocks();
  delete process.env.SITE_MESSAGE_IP_HASH_KEY;
});

describe('submitContactMessage', () => {
  it('受け付けたら DB の関数に渡し、応答の後に要対応へ知らせる', async () => {
    mockGetCurrentMember.mockResolvedValue({ ok: true, profileId: 'profile-1' });
    await expect(submitContactMessage(form(contact))).resolves.toEqual({ ok: true });

    expect(mockVerify).toHaveBeenCalledWith('token', '203.0.113.1');
    const [name, args] = mockRpc.mock.calls[0];
    expect(name).toBe('submit_site_message');
    expect(args).toMatchObject({
      p_kind: 'contact',
      p_category: 'account',
      p_email: 'taro@example.com',
      p_url: null,
      p_body: 'ログインできません',
      p_profile_id: 'profile-1',
      p_user_agent: null,
    });
    expect(args.p_ip_hash).toMatch(/^[0-9a-f]{64}$/);

    expect(mockNotifySlack).not.toHaveBeenCalled();
    await Promise.all(mockAfterCallbacks.map(callback => callback()));
    expect(mockNotifySlack).toHaveBeenCalledWith('attention', expect.anything());
  });

  it('隠し欄に値があれば、受け付けたふりをして何もしない', async () => {
    await expect(
      submitContactMessage(form({ ...contact, hp_check: 'https://spam.example' }))
    ).resolves.toEqual({ ok: true });
    expect(mockVerify).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockAfterCallbacks).toEqual([]);
  });

  it('入力の誤りは欄ごとに返し、Turnstile も DB も呼ばない', async () => {
    const result = await submitContactMessage(form({ ...contact, category: '', email: 'x' }));
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { category: expect.any(String), email: expect.any(String) },
    });
    expect(mockVerify).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('Turnstile に断られたら保存しない。Sentry にも送らない', async () => {
    mockVerify.mockResolvedValue({ ok: false, reason: 'rejected' });
    const result = await submitContactMessage(form(contact));
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('ロボット') });
    expect(mockRpc).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it.each(['not_configured', 'misconfigured', 'unreachable'])(
    'Turnstile を確かめられない (%s) 時は送信の失敗にし、Sentry に送る',
    async reason => {
      mockVerify.mockResolvedValue({ ok: false, reason });
      expect(await submitContactMessage(form(contact))).toMatchObject({
        ok: false,
        error: expect.stringContaining('送信できませんでした'),
      });
      expect(mockRpc).not.toHaveBeenCalled();
      expect(Sentry.captureMessage).toHaveBeenCalled();
    }
  );

  it('会員の読み取りに失敗しても受け付け、warning で残す', async () => {
    mockGetCurrentMember.mockRejectedValue(new Error('profiles down'));
    expect(await submitContactMessage(form(contact))).toEqual({ ok: true });
    expect(mockRpc.mock.calls[0][1]).toMatchObject({ p_profile_id: null });
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Member lookup failed on a site message',
      expect.objectContaining({ level: 'warning' })
    );
  });

  it('回数の制限に当たったら知らせず、そう伝える', async () => {
    mockRpc.mockResolvedValue({ data: 'rate_limited', error: null });
    expect(await submitContactMessage(form(contact))).toMatchObject({
      ok: false,
      error: expect.stringContaining('1 時間'),
    });
    expect(mockAfterCallbacks).toEqual([]);
  });

  it('DB の失敗は送信の失敗にして、行の中身 (details) を除いて Sentry に送る', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: {
        code: '23514',
        message: 'violates check constraint',
        details: 'Failing row contains (secret@example.com)',
      },
    });
    expect(await submitContactMessage(form(contact))).toMatchObject({ ok: false });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    const sent = jest.mocked(Sentry.captureException).mock.calls[0][0] as Error;
    expect(sent.message).toBe('submit_site_message failed: 23514 violates check constraint');
    expect(JSON.stringify(sent)).not.toContain('secret@example.com');
  });

  it('ハッシュの鍵が無ければ保存しない', async () => {
    delete process.env.SITE_MESSAGE_IP_HASH_KEY;
    expect(await submitContactMessage(form(contact))).toMatchObject({ ok: false });
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe('submitFeedbackMessage', () => {
  const feedback = { hp_check: '', 'cf-turnstile-response': 'token', email: '' };

  it('不具合の報告にだけブラウザと端末の種類を添え、お知らせへ送る', async () => {
    await submitFeedbackMessage(
      form({ ...feedback, category: 'bug', url: 'https://example.com/a', body: '崩れる' })
    );
    expect(mockRpc.mock.calls[0][1]).toMatchObject({
      p_kind: 'feedback',
      p_category: 'bug',
      p_url: 'https://example.com/a',
      p_email: null,
      p_user_agent: 'Mozilla/5.0 (iPhone)',
    });
    await Promise.all(mockAfterCallbacks.map(callback => callback()));
    expect(mockNotifySlack).toHaveBeenCalledWith('notice', expect.anything());

    mockRpc.mockClear();
    await submitFeedbackMessage(
      form({ ...feedback, category: 'feature', url: 'https://example.com/a', body: '速く' })
    );
    expect(mockRpc.mock.calls[0][1]).toMatchObject({
      p_category: 'feature',
      p_url: null,
      p_user_agent: null,
    });
  });
});
