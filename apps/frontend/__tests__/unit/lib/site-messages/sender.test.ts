import { describe, expect, it, jest } from '@jest/globals';

jest.mock('server-only', () => ({}));

import { clientIpOf, hashSender } from '@/lib/site-messages/sender';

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

describe('hashSender', () => {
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
