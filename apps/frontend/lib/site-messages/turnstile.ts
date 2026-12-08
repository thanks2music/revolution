import 'server-only';

/**
 * Cloudflare Turnstile のトークンをサーバーで確かめる (お問い合わせ・ご要望のフォーム、one-more-time #288)。
 *
 * - ブラウザのウィジェットが作ったトークンを siteverify に送り、`success` を見る
 *   (https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
 * - トークンは 5 分で切れ、1 回しか使えない。切れた時も false になるので、フォームはウィジェットを作り直す
 * - 確かめられない時 (鍵が無い・Cloudflare に届かない) は false にして送信を断る (通す側に倒さない)
 * - 断られた理由が鍵や Cloudflare 側 (`invalid-input-secret`・`internal-error` など) なら、利用者の操作ではないので
 *   `misconfigured` にする ({@link isUserError} が false になり、呼び出し側が Sentry に送る)。トークンの期限切れ・使い回しなどは `rejected`
 *
 * ローカルと Preview は Cloudflare のテスト用の鍵 (いつも通る) を env に入れる
 * (https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
 */

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 10_000;
/** トークンの最大の長さ (公式の Token characteristics) */
const TOKEN_MAX_CHARS = 2048;

export type TurnstileResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'missing_token' | 'not_configured' | 'rejected' | 'misconfigured' | 'unreachable';
    };

/** 利用者の操作 (トークンが無い・切れた・使い回した) で断られたか。それ以外は鍵や Cloudflare 側の問題で、Sentry に送る */
export function isUserError(reason: Extract<TurnstileResult, { ok: false }>['reason']): boolean {
  return reason === 'missing_token' || reason === 'rejected';
}

/** 利用者の操作ではなく、鍵や Cloudflare 側に原因がある error-codes (公式の Error codes reference) */
const CONFIGURATION_ERRORS = new Set([
  'missing-input-secret',
  'invalid-input-secret',
  'bad-request',
  'internal-error',
]);

export async function verifyTurnstileToken(
  token: string | null | undefined,
  remoteIp: string | null,
  secret: string | undefined = process.env.TURNSTILE_SECRET_KEY,
  siteKey: string | undefined = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
): Promise<TurnstileResult> {
  // サイトキーが無いとウィジェットが出ず、トークンも送られない。利用者の操作の誤りに見えないよう、先に確かめる
  if (!secret || !siteKey) return { ok: false, reason: 'not_configured' };
  if (!token || token.length > TOKEN_MAX_CHARS) return { ok: false, reason: 'missing_token' };

  const form = new URLSearchParams({ secret, response: token });
  if (remoteIp) form.set('remoteip', remoteIp);

  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return { ok: false, reason: 'unreachable' };
    const body = (await response.json()) as { success?: unknown; 'error-codes'?: unknown };
    if (body.success === true) return { ok: true };
    const codes = Array.isArray(body['error-codes']) ? body['error-codes'] : [];
    return codes.some(code => CONFIGURATION_ERRORS.has(String(code)))
      ? { ok: false, reason: 'misconfigured' }
      : { ok: false, reason: 'rejected' };
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
}
