import { describe, expect, it, jest } from '@jest/globals';

/**
 * `app/robots.ts` の検査。
 *
 * `/search` は絞り込みの組み合わせごとに URL が増え、クローラーが辿り続けると関数の呼び出しが
 * 際限なく増える。どの User-agent のグループでも `/search` を disallow していることを固定する。
 * robots.txt は User-agent が一致したグループだけを読むので、グループを足した時に書き漏らすと
 * そのクローラーには効かない。
 *
 * 逆に、それ以外のページのクロールは止めない。公開まではサイト全体を noindex にしていて
 * (`lib/metadata.ts` の `SITE_INDEXABLE`)、noindex はクロールされないと読まれないため。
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
      // disallow の無いグループを足した時も、どのグループかが分かるように userAgent を添える
      expect({ userAgent: rule.userAgent, disallow: [rule.disallow ?? []].flat() }).toEqual({
        userAgent: rule.userAgent,
        disallow: expect.arrayContaining(['/search']),
      });
    }
  });

  it('止めるのは決めたパスだけ (サイト全体のクロールは止めない)', async () => {
    const robots = (await import('@/app/robots')).default;
    const allowed = ['/api/', '/_next/', '/admin/', '/search'];

    for (const rule of [robots().rules].flat()) {
      for (const path of [rule.disallow ?? []].flat()) {
        expect(allowed).toContain(path);
      }
    }
  });
});
