import 'server-only';

import { createHmac } from 'node:crypto';

/**
 * フォームの送り手を数えるための部品 (one-more-time #288)。
 *
 * IP アドレスそのものは DB に残さず、サーバーの鍵で作った HMAC-SHA256 だけを残す
 * (鍵を知らなければ、IPv4 の全件を試してもハッシュから IP アドレスに戻せない)。
 */

/**
 * 送り手の IP アドレス。Vercel は `x-real-ip` と `x-forwarded-for` に送り手の IP アドレスを入れる
 * (https://vercel.com/docs/headers/request-headers)。どちらも無い時 (手元の開発サーバーなど) は null
 */
export function clientIpOf(headers: Pick<Headers, 'get'>): string | null {
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || null;
}

/** IP アドレスの HMAC-SHA256 (16 進 64 字)。IP アドレスが分からない時は、その人たちを 1 人として数える */
export function hashSender(ip: string | null, key: string): string {
  return createHmac('sha256', key)
    .update(ip ?? 'unknown')
    .digest('hex');
}
