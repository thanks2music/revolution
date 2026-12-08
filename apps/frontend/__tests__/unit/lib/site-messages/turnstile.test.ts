import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('server-only', () => ({}));

import { verifyTurnstileToken } from '@/lib/site-messages/turnstile';

/** Turnstile のトークンをサーバーで確かめる (one-more-time #288)。確かめられない時は通さない */
let fetchMock: jest.Mock<typeof fetch>;

beforeEach(() => {
  fetchMock = jest.fn<typeof fetch>();
  global.fetch = fetchMock;
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'site-key';
});
afterEach(() => {
  jest.restoreAllMocks();
});

const respond = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('verifyTurnstileToken', () => {
  it('siteverify に秘密鍵・トークン・IP アドレスを送り、success を見る', async () => {
    respond({ success: true });
    await expect(verifyTurnstileToken('token', '203.0.113.1', 'secret')).resolves.toEqual({
      ok: true,
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const form = init?.body as URLSearchParams;
    expect(Object.fromEntries(form)).toEqual({
      secret: 'secret',
      response: 'token',
      remoteip: '203.0.113.1',
    });
  });

  it('IP アドレスが分からなければ remoteip を送らない', async () => {
    respond({ success: true });
    await verifyTurnstileToken('token', null, 'secret');
    expect((fetchMock.mock.calls[0][1]?.body as URLSearchParams).has('remoteip')).toBe(false);
  });

  it('断られた・トークンが無い・長すぎる時は通さない', async () => {
    respond({ success: false, 'error-codes': ['timeout-or-duplicate'] });
    await expect(verifyTurnstileToken('token', null, 'secret')).resolves.toEqual({
      ok: false,
      reason: 'rejected',
    });
    await expect(verifyTurnstileToken('', null, 'secret')).resolves.toEqual({
      ok: false,
      reason: 'missing_token',
    });
    await expect(verifyTurnstileToken('x'.repeat(2049), null, 'secret')).resolves.toEqual({
      ok: false,
      reason: 'missing_token',
    });
  });

  it('鍵や Cloudflare 側が原因の error-codes は misconfigured にする (利用者の操作ではない)', async () => {
    for (const code of [
      'missing-input-secret',
      'invalid-input-secret',
      'bad-request',
      'internal-error',
    ]) {
      respond({ success: false, 'error-codes': [code] });
      await expect(verifyTurnstileToken('token', null, 'secret')).resolves.toEqual({
        ok: false,
        reason: 'misconfigured',
      });
    }
    for (const code of [
      'invalid-input-response',
      'timeout-or-duplicate',
      'missing-input-response',
    ]) {
      respond({ success: false, 'error-codes': [code] });
      await expect(verifyTurnstileToken('token', null, 'secret')).resolves.toEqual({
        ok: false,
        reason: 'rejected',
      });
    }
  });

  it('サイトキーが無い時は、トークンが無くても not_configured にする (ウィジェットが出ず、全員が送れない)', async () => {
    await expect(verifyTurnstileToken('', null, 'secret', '')).resolves.toEqual({
      ok: false,
      reason: 'not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('秘密鍵が無い・Cloudflare に届かない時も通さない', async () => {
    await expect(verifyTurnstileToken('token', null, '')).resolves.toEqual({
      ok: false,
      reason: 'not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    respond({}, 500);
    await expect(verifyTurnstileToken('token', null, 'secret')).resolves.toEqual({
      ok: false,
      reason: 'unreachable',
    });
    fetchMock.mockRejectedValue(new Error('network'));
    await expect(verifyTurnstileToken('token', null, 'secret')).resolves.toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});
