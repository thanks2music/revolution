import 'server-only';

import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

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
    .update(ip ? senderKeyOf(ip) : 'unknown')
    .digest('hex');
}

/**
 * 数える単位。IPv6 は先頭の 64 bit (/64) にまとめる。1 つの回線は /64 を丸ごと持つことが多く、
 * アドレスごとに数えると、送るたびにアドレスを変えて上限を避けられるため
 */
export function senderKeyOf(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  // IPv4 を埋め込んだ形 (::ffff:192.0.2.1) は、末尾の IPv4 が 2 つの区切りの分になる
  const width = (part: string[]) =>
    part.reduce((sum, group) => sum + (group.includes('.') ? 2 : 1), 0);
  const groups = ip.includes('::')
    ? [...left, ...Array<string>(8 - width(left) - width(right)).fill('0'), ...right]
    : left;
  return `${groups
    .slice(0, 4)
    .map(group => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
