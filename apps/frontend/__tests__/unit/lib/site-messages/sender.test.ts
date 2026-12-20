import { describe, expect, it, jest } from '@jest/globals';

jest.mock('server-only', () => ({}));

import { clientIpOf, hashSender, senderKeyOf } from '@/lib/site-messages/sender';

/** フォームの送り手を数えるための部品 (one-more-time #288) */
describe('clientIpOf', () => {
  const headers = (values: Record<string, string>) => new Headers(values);

  it('x-real-ip を優先し、無ければ x-forwarded-for の先頭を使う', () => {
    expect(
      clientIpOf(headers({ 'x-real-ip': '203.0.113.1', 'x-forwarded-for': '198.51.100.1' }))
    ).toBe('203.0.113.1');
    expect(clientIpOf(headers({ 'x-forwarded-for': ' 198.51.100.1 , 10.0.0.1' }))).toBe(
      '198.51.100.1'
    );
  });

  it('どちらも無ければ null', () => {
    expect(clientIpOf(headers({}))).toBeNull();
  });
});

describe('senderKeyOf', () => {
  it('IPv4 はそのまま', () => {
    expect(senderKeyOf('203.0.113.1')).toBe('203.0.113.1');
  });

  it('IPv6 は書き方によらず /64 にまとめる', () => {
    const key = '2001:db8:0:1::/64';
    expect(senderKeyOf('2001:db8:0:1::1')).toBe(key);
    expect(senderKeyOf('2001:0DB8:0000:0001:aaaa:bbbb:cccc:dddd')).toBe(key);
    expect(senderKeyOf('2001:db8::1:ffff:1:2:3')).toBe(key);
    expect(senderKeyOf('2001:db8:0:2::1')).not.toBe(key);
    expect(senderKeyOf('::1')).toBe('0:0:0:0::/64');
  });

  it('ゾーン付きの IPv6 は、ゾーンを外して数える', () => {
    expect(senderKeyOf('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
  });

  it('IPv4 を埋め込んだ IPv6 は、中の IPv4 で数える (IPv4 の送り手を 1 つにまとめない)', () => {
    expect(senderKeyOf('::ffff:203.0.113.1')).toBe('203.0.113.1');
    expect(senderKeyOf('::ffff:cb00:7101')).toBe('203.0.113.1');
    expect(senderKeyOf('::203.0.113.1')).toBe('203.0.113.1');
    expect(senderKeyOf('64:ff9b::203.0.113.1')).toBe('203.0.113.1');
    expect(senderKeyOf('::ffff:203.0.113.2')).not.toBe(senderKeyOf('::ffff:203.0.113.1'));
  });
});

describe('hashSender', () => {
  it('同じ /64 の IPv6 は 1 人として数える', () => {
    expect(hashSender('2001:db8:0:1::1', 'k'.repeat(32))).toBe(
      hashSender('2001:db8:0:1::2', 'k'.repeat(32))
    );
  });

  it('同じ IP と鍵なら同じ値、鍵が違えば別の値になり、IP アドレスそのものは含まない', () => {
    const a = hashSender('203.0.113.1', 'k'.repeat(32));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(hashSender('203.0.113.1', 'k'.repeat(32)));
    expect(a).not.toBe(hashSender('203.0.113.1', 'j'.repeat(32)));
    expect(a).not.toBe(hashSender('203.0.113.2', 'k'.repeat(32)));
    expect(a).not.toContain('203');
  });

  it('IP アドレスが分からない人たちは 1 人として数える', () => {
    expect(hashSender(null, 'k'.repeat(32))).toBe(hashSender(null, 'k'.repeat(32)));
  });
});
