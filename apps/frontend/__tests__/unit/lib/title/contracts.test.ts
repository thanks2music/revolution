import { describe, expect, it } from '@jest/globals';

import { titleMediaLabels } from '@/lib/title/contracts';

describe('titleMediaLabels', () => {
  it('作品の媒体を表示のラベルにする (順を保つ)', () => {
    expect(titleMediaLabels(['manga', 'anime'])).toEqual(['漫画', 'アニメ']);
    expect(titleMediaLabels(['musician', 'tv_program'])).toEqual(['ミュージシャン', 'テレビ番組']);
  });

  it('媒体が無ければ空、知らない値はそのまま出す', () => {
    expect(titleMediaLabels([])).toEqual([]);
    expect(titleMediaLabels(['podcast'])).toEqual(['podcast']);
  });
});
