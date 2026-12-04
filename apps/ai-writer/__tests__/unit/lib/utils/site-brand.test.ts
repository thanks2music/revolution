import { describe, expect, it } from '@jest/globals';

import { prefixSiteBrand, resolveSiteBrand } from '@/lib/utils/site-brand';
import type { EventDataOccurrence } from '@revolution/schemas/mdx-frontmatter';

function occ(venueLabel: string | null): EventDataOccurrence {
  return { venue_slug: null, venue_label: venueLabel, starts_on: '2026-12-19', ends_on: '2027-01-11', official_url: null };
}

/** Made-up brands and hosts (the real dictionary is private) */
const HOSTS = { 'www.cafe-a.example': 'カフェA' };
const BRANDS = ['カフェA', 'カフェB'];

describe('resolveSiteBrand', () => {
  it('returns the brand of a listed host, ignoring case', () => {
    expect(resolveSiteBrand('https://WWW.Cafe-A.example/event/1.html', HOSTS)).toBe('カフェA');
  });

  it('ignores a leading www. on either side (the same as the Vision skip list)', () => {
    expect(resolveSiteBrand('https://cafe-a.example/', HOSTS)).toBe('カフェA');
    expect(resolveSiteBrand('https://www.cafe-a.example/', { 'cafe-a.example': 'カフェA' })).toBe('カフェA');
  });

  it('returns null for an unlisted host, a host that only contains a listed one, a bad URL or no dictionary', () => {
    expect(resolveSiteBrand('https://shop.cafe-a.example/', HOSTS)).toBeNull();
    expect(resolveSiteBrand('https://www.cafe-a.example.evil.test/', HOSTS)).toBeNull();
    expect(resolveSiteBrand('not a url', HOSTS)).toBeNull();
    expect(resolveSiteBrand('https://www.cafe-a.example/', undefined)).toBeNull();
    expect(resolveSiteBrand(null, HOSTS)).toBeNull();
  });
});

describe('prefixSiteBrand', () => {
  it('adds the site brand to a venue label that starts with no brand', () => {
    const result = prefixSiteBrand([occ('渋谷店'), occ('カフェA 梅田店')], 'カフェA', BRANDS);
    expect(result.occurrences.map((o) => o.venue_label)).toEqual(['カフェA 渋谷店', 'カフェA 梅田店']);
    expect(result.changes).toEqual(['渋谷店 → カフェA 渋谷店']);
  });

  it('leaves a venue of another brand as it is (a venue of another company on the brand\'s site)', () => {
    const result = prefixSiteBrand([occ('カフェB 新宿店')], 'カフェA', BRANDS);
    expect(result.occurrences[0].venue_label).toBe('カフェB 新宿店');
    expect(result.changes).toEqual([]);
  });

  it('does not add the brand to values that are not venues (prefectures, online stores)', () => {
    const result = prefixSiteBrand([occ('東京'), occ('オンラインストア'), occ('渋谷店')], 'カフェA', BRANDS, ['東京都']);
    expect(result.occurrences.map((o) => o.venue_label)).toEqual(['東京', 'オンラインストア', 'カフェA 渋谷店']);
  });

  it('does not add the brand again when the label has it elsewhere or in another width or case', () => {
    const result = prefixSiteBrand([occ('渋谷 カフェA'), occ('ｶﾌｪＡ 梅田店')], 'カフェA', BRANDS);
    expect(result.occurrences.map((o) => o.venue_label)).toEqual(['渋谷 カフェA', 'ｶﾌｪＡ 梅田店']);
  });

  it('merges occurrences that become the same after adding the brand', () => {
    const result = prefixSiteBrand([occ('渋谷店'), occ('カフェA渋谷店'), occ('カフェA 梅田店')], 'カフェA', BRANDS);
    expect(result.occurrences.map((o) => o.venue_label)).toEqual(['カフェA 渋谷店', 'カフェA 梅田店']);
  });

  it('does nothing without a site brand, and keeps empty labels', () => {
    expect(prefixSiteBrand([occ('渋谷店')], null, BRANDS).occurrences[0].venue_label).toBe('渋谷店');
    // 名前の無い要素は補わない (同じ期間なら、正規化と同じ鍵で 1 つにまとまる)
    expect(prefixSiteBrand([occ(null)], 'カフェA', BRANDS).occurrences.map((o) => o.venue_label)).toEqual([null]);
    expect(prefixSiteBrand([occ('')], 'カフェA', BRANDS).occurrences.map((o) => o.venue_label)).toEqual(['']);
  });

  it('does not change the input', () => {
    const input = [occ('渋谷店')];
    prefixSiteBrand(input, 'カフェA', BRANDS);
    expect(input[0].venue_label).toBe('渋谷店');
  });

  it('inserts a space after the site brand when the label runs them together, and leaves other brands alone', () => {
    const result = prefixSiteBrand([occ('カフェA梅田店'), occ('カフェB新宿店'), occ('カフェA')], 'カフェA', BRANDS);
    expect(result.occurrences.map((o) => o.venue_label)).toEqual(['カフェA 梅田店', 'カフェB新宿店', 'カフェA']);
    expect(result.changes).toEqual(['カフェA梅田店 → カフェA 梅田店']);
  });

  it('does not split a longer brand that starts with the site brand (the longest brand wins)', () => {
    // 「カフェAプラス」が辞書のブランドなら、「カフェA」のサイトでも割らない
    const result = prefixSiteBrand([occ('カフェAプラス 渋谷店')], 'カフェA', [...BRANDS, 'カフェAプラス']);
    expect(result.occurrences[0].venue_label).toBe('カフェAプラス 渋谷店');
  });

  it('treats the site brand as a brand even when the brand list lacks it', () => {
    const result = prefixSiteBrand([occ('カフェA 渋谷店')], 'カフェA', ['カフェB']);
    expect(result.occurrences[0].venue_label).toBe('カフェA 渋谷店');
  });
});
