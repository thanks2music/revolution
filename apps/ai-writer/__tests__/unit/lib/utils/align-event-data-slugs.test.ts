/**
 * alignEventDataSlugs (Layer 1): event_data の作品の slug を辞書の slug にそろえる
 *
 * 辞書は架空の作品の fixture (実辞書は private repo の同期コピーで CI に無い)。
 */
import { describe, expect, it } from '@jest/globals';

import type { EventData } from '@revolution/schemas/mdx-frontmatter';

import { alignEventDataSlugs, type TitleDictionary } from '@/lib/utils/align-event-data-slugs';

const ENTRIES: Record<string, { slug: string; aliases: string[] }> = {
  作品A: { slug: 'work-a', aliases: ['alias-a', 'old-work-a'] },
  作品B: { slug: 'work-b', aliases: [] },
  作品W: { slug: 'work-a-x', aliases: ['work'] },
  // 別名が辞書の slug の先頭・末尾の区切りになっている作品
  作品G: { slug: 'grand-work-dreaming', aliases: ['grand-work', 'work-dreaming'] },
  // 短い別名を持つ作品
  作品S: { slug: 'short-alias-work', aliases: ['86'] },
  // 続編の作品 (辞書の slug の末尾に期の番号がある)
  作品C2: { slug: 'work-c-season-2', aliases: [] },
  作品D2: { slug: 'work-d-2', aliases: [] },
};

const dictionary: TitleDictionary = {
  slugOfTitle: (title) => ENTRIES[title]?.slug ?? null,
  canonicalOfSlug: (slug) => {
    for (const entry of Object.values(ENTRIES)) {
      if (entry.slug === slug || entry.aliases.includes(slug)) return entry.slug;
    }
    return null;
  },
  slugAliasesOf: (slug) => Object.values(ENTRIES).find((entry) => entry.slug === slug)?.aliases ?? [],
};

const eventData = (overrides: Partial<EventData>): EventData => ({
  primary_category_slug: 'collabo-cafe',
  title_slugs: [],
  supplementary_category_slugs: [],
  occurrences: [{ venue_slug: null, venue_label: '会場', starts_on: '2026-11-01', ends_on: null, official_url: null }],
  ...overrides,
});

describe('alignEventDataSlugs: 単一作品', () => {
  it('辞書に無い綴りの slug を、作品名を辞書で引いた slug に置き換え、event_slug の作品の部分も直す', () => {
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['sakuhin-romaji'], event_slug: 'sakuhin-romaji-cafe-x' }),
      works: [{ title: '作品A', is_primary: true }],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.title_slugs).toEqual(['work-a']);
    expect(result.eventData.event_slug).toBe('work-a-cafe-x');
    expect(result.changes).toEqual([
      'title_slugs: sakuhin-romaji → work-a',
      'event_slug: sakuhin-romaji-cafe-x → work-a-cafe-x',
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('slug の形の別名 (旧 slug やローマ字) は辞書の slug にする', () => {
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['alias-a'], event_slug: 'alias-a-cafe-2026' }),
      works: [{ title: '作品A', is_primary: true }],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.title_slugs).toEqual(['work-a']);
    expect(result.eventData.event_slug).toBe('work-a-cafe-2026');
  });

  it('title_slugs が辞書どおりでも、event_slug にある別名の綴りは直す', () => {
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['work-a'], event_slug: 'old-work-a-cafe' }),
      works: [{ title: '作品A', is_primary: true }],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.event_slug).toBe('work-a-cafe');
    expect(result.changes).toEqual(['event_slug: old-work-a-cafe → work-a-cafe']);
  });

  it('すでに辞書どおりなら何も変えない', () => {
    const input = eventData({ title_slugs: ['work-a'], event_slug: 'work-a-cafe' });
    const result = alignEventDataSlugs({ eventData: input, works: [{ title: '作品A', is_primary: true }], workSlug: 'work-a', dictionary });
    expect(result.eventData).toEqual(input);
    expect(result.changes).toEqual([]);
  });

  it('作品名が辞書に無くても、記事の work_slug が辞書の slug ならそれを使う', () => {
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['romaji'], event_slug: 'romaji-cafe' }),
      works: [{ title: '作品A 副題つき', is_primary: true }],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.title_slugs).toEqual(['work-a']);
    expect(result.eventData.event_slug).toBe('work-a-cafe');
  });

  it('辞書に無い作品は LLM の値のまま残し、作品名を返す', () => {
    const input = eventData({ title_slugs: ['llm-slug'], event_slug: 'llm-slug-cafe' });
    const result = alignEventDataSlugs({
      eventData: input,
      works: [{ title: '辞書に無い作品', is_primary: true }],
      workSlug: 'ai-fallback-slug',
      dictionary,
    });
    expect(result.eventData).toEqual(input);
    expect(result.unknownWorks).toEqual(['辞書に無い作品']);
  });
});

describe('alignEventDataSlugs: 複数作品', () => {
  it('1 対 1 で決まる分を置き換え、主作品を先頭に移す', () => {
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['work-b', 'romaji-a'], event_slug: 'romaji-a-x-work-b-cafe' }),
      works: [
        { title: '作品A', is_primary: true },
        { title: '作品B', is_primary: false },
      ],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.title_slugs).toEqual(['work-a', 'work-b']);
    expect(result.eventData.event_slug).toBe('work-a-x-work-b-cafe');
  });

  it('辞書に無い作品があり、辞書で引けない要素がその作品の slug かもしれないときは置き換えない', () => {
    // LLM が作品A を書き落とし、辞書に無い作品の slug だけを書いた場合に、それを作品A にしない
    const input = eventData({ title_slugs: ['other-romaji'], event_slug: 'other-romaji-cafe' });
    const result = alignEventDataSlugs({
      eventData: input,
      works: [
        { title: '作品A', is_primary: true },
        { title: '辞書に無い作品', is_primary: false },
      ],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData).toEqual(input);
    expect(result.warnings).toHaveLength(1);
  });

  it('辞書に無い作品の slug が辞書の slug として書かれていれば、残りの 1 対 1 は置き換える', () => {
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['romaji-a', 'work-b'] }),
      works: [
        { title: '作品A', is_primary: true },
        { title: '作品B の別の書き方', is_primary: false },
      ],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.title_slugs).toEqual(['work-a', 'work-b']);
  });

  it('2 つ以上ずれて対応が決まらなければ置き換えず、警告を返す', () => {
    const input = eventData({ title_slugs: ['romaji-a', 'romaji-b'], event_slug: 'romaji-a-romaji-b-cafe' });
    const result = alignEventDataSlugs({
      eventData: input,
      works: [
        { title: '作品A', is_primary: true },
        { title: '作品B', is_primary: false },
      ],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.title_slugs).toEqual(['romaji-a', 'romaji-b']);
    expect(result.eventData.event_slug).toBe('romaji-a-romaji-b-cafe');
    expect(result.warnings).toHaveLength(1);
  });
});

describe('alignEventDataSlugs: event_slug の差し替え', () => {
  it('区切り (ハイフン) 単位でだけ差し替える', () => {
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['alias-a'], event_slug: 'alias-ab-cafe-special-alias-a' }),
      works: [{ title: '作品A', is_primary: true }],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.event_slug).toBe('alias-ab-cafe-special-work-a');
  });

  it('差し替えた後の文字列に、別の綴りをもう一度当てない', () => {
    // 作品W の別名「work」を「work-a-x」に差し替えた後、その中の「work」に再び当てない
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['work-a-x'], event_slug: 'work-cafe' }),
      works: [{ title: '作品W', is_primary: true }],
      workSlug: 'work-a-x',
      dictionary,
    });
    expect(result.eventData.event_slug).toBe('work-a-x-cafe');
  });

  it('すでに辞書の slug を含む event_slug は、その一部分である別名で書き換えない (何度通しても同じ)', () => {
    const works = [{ title: '作品G', is_primary: true }];
    const first = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['grand-work-dreaming'], event_slug: 'grand-work-dreaming-cafe-2026' }),
      works,
      workSlug: 'grand-work-dreaming',
      dictionary,
    });
    expect(first.eventData.event_slug).toBe('grand-work-dreaming-cafe-2026');
    expect(first.changes).toEqual([]);
    const second = alignEventDataSlugs({ eventData: first.eventData, works, workSlug: 'grand-work-dreaming', dictionary });
    expect(second.eventData).toEqual(first.eventData);
  });

  it('辞書の slug を含まない event_slug の別名 (先頭・末尾の区切り) は辞書の slug にする', () => {
    const works = [{ title: '作品G', is_primary: true }];
    const prefix = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['grand-work'], event_slug: 'grand-work-cafe' }),
      works,
      workSlug: 'grand-work-dreaming',
      dictionary,
    });
    expect(prefix.eventData.event_slug).toBe('grand-work-dreaming-cafe');
    const suffix = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['grand-work-dreaming'], event_slug: 'special-work-dreaming-cafe' }),
      works,
      workSlug: 'grand-work-dreaming',
      dictionary,
    });
    expect(suffix.eventData.event_slug).toBe('special-grand-work-dreaming-cafe');
  });

  it('4 文字に満たない別名は event_slug の差し替えに使わない (LLM が書いた綴りは使う)', () => {
    const works = [{ title: '作品S', is_primary: true }];
    const byAlias = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['short-alias-work'], event_slug: 'short-alias-work-cafe-86' }),
      works,
      workSlug: 'short-alias-work',
      dictionary,
    });
    expect(byAlias.eventData.event_slug).toBe('short-alias-work-cafe-86');
    const byLlm = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['86'], event_slug: '86-cafe' }),
      works,
      workSlug: 'short-alias-work',
      dictionary,
    });
    expect(byLlm.eventData.event_slug).toBe('short-alias-work-cafe');
  });

  it('event_slug が無ければ足さない', () => {
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['alias-a'] }),
      works: [{ title: '作品A', is_primary: true }],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData).not.toHaveProperty('event_slug');
    expect(result.eventData.title_slugs).toEqual(['work-a']);
  });
});

/**
 * LLM が作品の slug を期の番号なしで書き (`work-c`)、event_slug にその後ろへ番号を書いた (`work-c-2-cafe`) とき、
 * 辞書の slug (`work-c-season-2`) に差し替えると番号が重なる (`work-c-season-2-2-cafe`、2026-12 の実例)
 */
describe('alignEventDataSlugs: 差し替えた後の期の番号の重なり', () => {
  const sequel = (eventSlug: string, title = '作品C2', titleSlug = 'work-c') =>
    alignEventDataSlugs({
      eventData: eventData({ title_slugs: [titleSlug], event_slug: eventSlug }),
      works: [{ title, is_primary: true }],
      workSlug: 'work-c-season-2',
      dictionary,
    });

  it('差し替えた辞書の slug の末尾と同じ番号が直後に続けば、その区切りを除く', () => {
    const result = sequel('work-c-2-cafe-2026');
    expect(result.eventData.title_slugs).toEqual(['work-c-season-2']);
    expect(result.eventData.event_slug).toBe('work-c-season-2-cafe-2026');
  });

  it('辞書の slug の末尾が -N の形で、直後が season-N の形でも除く', () => {
    expect(sequel('work-d-season-2-cafe', '作品D2', 'work-d').eventData.event_slug).toBe('work-d-2-cafe');
  });

  it('直後の番号が違えば残す (期の番号ではない)', () => {
    expect(sequel('work-c-3-cafe').eventData.event_slug).toBe('work-c-season-2-3-cafe');
    // 番号の一部分だけが同じ区切りも残す
    expect(sequel('work-c-20-cafe').eventData.event_slug).toBe('work-c-season-2-20-cafe');
  });

  it('直後の番号の区切りがそれ自体で差し替えの対象なら、重なりでなくても差し替える', () => {
    // 数字だけの綴り (LLM が書いた作品の slug) が、別の作品の綴りの直後に続く 2 作品のコラボ
    const result = alignEventDataSlugs({
      eventData: eventData({ title_slugs: ['alias-a', '86'], event_slug: 'alias-a-86-cafe' }),
      works: [
        { title: '作品A', is_primary: true },
        { title: '作品S', is_primary: false },
      ],
      workSlug: 'work-a',
      dictionary,
    });
    expect(result.eventData.event_slug).toBe('work-a-short-alias-work-cafe');
  });

  it('差し替えが無ければ変えない (辞書の slug の後ろの番号は、LLM が書いたまま)', () => {
    const result = sequel('work-c-season-2-2-cafe', '作品C2', 'work-c-season-2');
    expect(result.eventData.event_slug).toBe('work-c-season-2-2-cafe');
    expect(result.changes).toEqual([]);
  });
});
