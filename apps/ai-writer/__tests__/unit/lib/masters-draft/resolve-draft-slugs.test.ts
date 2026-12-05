/**
 * resolveDraftSlugs: 一覧に無い作品・会場の下書きの slug を作る (AI は偽の関数に差し替える)
 */
import { describe, expect, it, jest } from '@jest/globals';

import type { UnknownMasters } from '@/lib/masters-draft/find-unknown-masters';
import { resolveDraftSlugs, type GenerateSlug } from '@/lib/masters-draft/resolve-draft-slugs';

const SLUGS: Record<string, string> = {
  新しい作品: 'new-work',
  港店: 'minato',
  'NEW BRAND': 'new-brand',
  海浜店: 'kaihin',
  空港店: 'kuko',
  架空ホール: 'kaku-hall',
};

const fakeGenerate = jest.fn<GenerateSlug>(async (text) => {
  const slug = SLUGS[text];
  if (slug === undefined) throw new Error(`no slug for ${text}`);
  return slug;
});

const UNKNOWN: UnknownMasters = {
  works: [{ name: '新しい作品', articleSlug: 'llm-new-work' }],
  venues: [
    { label: 'テストカフェ 港店', name: 'テストカフェ 港店', brand: { kind: 'known', name: 'テストカフェ', slug: 'test-cafe' }, location: '港店', prefecture: '東京都' },
    { label: 'NEW BRAND 海浜店', name: 'NEW BRAND 海浜店', brand: { kind: 'new', name: 'NEW BRAND' }, location: '海浜店', prefecture: null },
    { label: 'NEW BRAND 空港店', name: 'NEW BRAND 空港店', brand: { kind: 'new', name: 'NEW BRAND' }, location: '空港店', prefecture: null },
    { label: '架空ホール', name: '架空ホール', brand: { kind: 'none' }, location: null, prefecture: null },
  ],
  unpairedSlugs: ['llm-x'],
};

describe('resolveDraftSlugs', () => {
  it('作品は作品名から、会場は {ブランド}-{立地} で作り、新しいブランドの slug は 1 回だけ作る', async () => {
    fakeGenerate.mockClear();
    const { draft, failed } = await resolveDraftSlugs(UNKNOWN, { generateSlug: fakeGenerate, dictionaryNames: ['新しい'] });
    expect(failed).toEqual([]);
    expect(draft.works).toEqual([{ name: '新しい作品', articleSlug: 'llm-new-work', slug: 'new-work', parentCandidate: '新しい' }]);
    expect(draft.venues.map((venue) => [venue.slug, venue.brand])).toEqual([
      ['test-cafe-minato', { kind: 'known', name: 'テストカフェ', slug: 'test-cafe' }],
      ['new-brand-kaihin', { kind: 'new', name: 'NEW BRAND', slug: 'new-brand' }],
      ['new-brand-kuko', { kind: 'new', name: 'NEW BRAND', slug: 'new-brand' }],
      ['kaku-hall', { kind: 'none' }],
    ]);
    expect(fakeGenerate.mock.calls.filter(([text]) => text === 'NEW BRAND')).toHaveLength(1);
    expect(fakeGenerate).toHaveBeenCalledWith('新しい作品', 'anime title');
    expect(draft.unpairedSlugs).toEqual(['llm-x']);
  });

  it('作品の英語名が分からなければ、ローマ字のプロンプトで作り直す', async () => {
    const generateSlug: GenerateSlug = async (text, context) => {
      if (context === 'anime title') throw new Error('UNKNOWN');
      return context === 'work name' ? 'romaji-work' : 'x';
    };
    const { draft } = await resolveDraftSlugs(
      { works: [{ name: '英語名の無い作品', articleSlug: null }], venues: [], unpairedSlugs: [] },
      { generateSlug, dictionaryNames: [] },
    );
    expect(draft.works.map((work) => work.slug)).toEqual(['romaji-work']);
  });

  it('slug を作れなかった物と、形式に合わない slug は下書きに入れず failed に返す', async () => {
    const { draft, failed } = await resolveDraftSlugs(
      { works: [{ name: '名前の無い作品', articleSlug: null }], venues: [], unpairedSlugs: [] },
      { generateSlug: async () => 'Bad Slug', dictionaryNames: [] },
    );
    expect(draft.works).toEqual([]);
    expect(failed).toEqual([{ name: '名前の無い作品', reason: expect.stringContaining('形式に合いません') }]);
  });
});
