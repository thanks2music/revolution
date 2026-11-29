import { describe, expect, it } from '@jest/globals';

import {
  PREFECTURES,
  fromAreaSlug,
  getAreaUrl,
  prefectureOfRegion,
  shortPrefectureName,
  toAreaSlug,
} from '@/lib/area/prefectures';

/** 都道府県とエリアのページの URL (Layer 1) */
describe('prefectures', () => {
  it('47 件で、名前もローマ字も重ならない', () => {
    expect(PREFECTURES).toHaveLength(47);
    expect(new Set(PREFECTURES.map(([name]) => name)).size).toBe(47);
    expect(new Set(PREFECTURES.map(([, slug]) => slug)).size).toBe(47);
  });

  it('名前とローマ字を行き来できる', () => {
    expect(toAreaSlug('東京都')).toBe('tokyo');
    expect(fromAreaSlug('osaka')).toBe('大阪府');
    expect(getAreaUrl('北海道')).toBe('/areas/hokkaido');
    expect(toAreaSlug('渋谷区')).toBeNull();
    expect(fromAreaSlug('edo')).toBeNull();
    expect(getAreaUrl('不明')).toBeNull();
  });

  it('短い名前は都府県を外し、北海道はそのまま', () => {
    expect(shortPrefectureName('東京都')).toBe('東京');
    expect(shortPrefectureName('京都府')).toBe('京都');
    expect(shortPrefectureName('愛知県')).toBe('愛知');
    expect(shortPrefectureName('北海道')).toBe('北海道');
  });

  it('会場の地域の表示から都道府県を取り出す', () => {
    expect(prefectureOfRegion('東京都 渋谷区')).toBe('東京都');
    expect(prefectureOfRegion('大阪府')).toBe('大阪府');
    expect(prefectureOfRegion('')).toBeNull();
    expect(prefectureOfRegion('渋谷区')).toBeNull();
    // 都府県を付けずに登録された会場、全角の空白
    expect(prefectureOfRegion('東京 渋谷区')).toBe('東京都');
    expect(prefectureOfRegion('京都\u3000京都市')).toBe('京都府');
    expect(prefectureOfRegion('北海道 札幌市')).toBe('北海道');
  });
});
