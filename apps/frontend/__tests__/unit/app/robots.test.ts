import { describe, expect, it, jest } from '@jest/globals';

/**
 * `app/robots.ts` の検査。
 *
 * `/search` は絞り込みの組み合わせごとに URL が増え、クローラーが辿り続けると関数の呼び出しが
 * 際限なく増える (2026-12 に bot の巡回で Vercel の使用量が膨らんだ)。どの User-agent の
 * グループでも `/search` を disallow していることを固定する。robots.txt は User-agent が
 * 一致したグループだけを読むので、グループを足した時に書き漏らすとそのクローラーには効かない。
 */

jest.mock('@/lib/env', () => ({
  env: {
    NEXT_PUBLIC_SITE_NAME: 'テストサイト名',
    NEXT_PUBLIC_SITE_DESCRIPTION: 'テスト説明',
    NEXT_PUBLIC_SITE_URL: 'https://example.com',
  },
}));

describe('robots.txt', () => {
  it('どのグループでも /search を disallow する', async () => {
    const robots = (await import('@/app/robots')).default;
    const rules = [robots().rules].flat();

    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect([rule.disallow].flat()).toContain('/search');
    }
  });
});
