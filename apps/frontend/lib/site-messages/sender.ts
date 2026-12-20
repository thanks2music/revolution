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
 * アドレスごとに数えると、送るたびにアドレスを変えて上限を避けられるため。
 * IPv4 を埋め込んだ IPv6 (`::ffff:192.0.2.1`・`::192.0.2.1`・NAT64 の `64:ff9b::/96`) は、中の IPv4 で数える
 * (/64 にまとめると、IPv4 の送り手が全員 1 人として数えられてしまう)
 */
export function senderKeyOf(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  // リンクローカルのゾーン (`fe80::1%eth0` の `%eth0`) は数える単位に関わらないので外す
  const groups = expandIpv6(ip.split('%')[0]);
  const zeros = (from: number, to: number) => groups.slice(from, to).every(group => group === 0);
  const embedsIpv4 =
    (zeros(0, 5) && (groups[5] === 0xffff || groups[5] === 0)) ||
    (groups[0] === 0x64 && groups[1] === 0xff9b && zeros(2, 6));
  if (embedsIpv4 && (groups[6] !== 0 || groups[7] > 1)) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.');
  }
  return `${groups
    .slice(0, 4)
    .map(group => group.toString(16))
    .join(':')}::/64`;
}

/** IPv6 を 16 bit ずつの 8 つの数にする (`::` を埋め、末尾の IPv4 の表記も 2 つに分ける) */
function expandIpv6(ip: string): number[] {
  const toGroups = (part: string) =>
    part
      ? part.split(':').flatMap(group => {
          if (!group.includes('.')) return [parseInt(group, 16)];
          const [a, b, c, d] = group.split('.').map(Number);
          return [(a << 8) | b, (c << 8) | d];
        })
      : [];
  const [head, tail] = ip.toLowerCase().split('::');
  const left = toGroups(head);
  if (tail === undefined) return left;
  const right = toGroups(tail);
  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
}
