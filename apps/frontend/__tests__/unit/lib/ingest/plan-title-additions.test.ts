import { describe, expect, it } from '@jest/globals';

import type { ArticleEventData, MasterSnapshot } from '@/lib/ingest/plan-ingest';
import { buildTitleDictionary, collectTitleMedia, planTitleAdditions } from '@/lib/ingest/plan-title-additions';

function snapshot(overrides: Partial<MasterSnapshot> = {}): MasterSnapshot {
  return {
    categoryIdBySlug: new Map(),
    titleIdBySlug: new Map([['my-hero-academia', 1]]),
    titleIdByAlias: new Map([['ヒロアカ', 1], ['boku-no-hero-academia', 1]]),
    venueIdBySlug: new Map(),
    venueByAlias: new Map(),
    existingOccurrences: new Map(),
    ...overrides,
  };
}

function article(titleSlugs: string[], titleMedia?: Record<string, string[]>): ArticleEventData {
  return {
    articleSlug: 'article',
    eventData: {
      primary_category_slug: 'collabo-cafe',
      title_slugs: titleSlugs,
      ...(titleMedia ? { title_media: titleMedia as never } : {}),
    },
  };
}

const dictionary = buildTitleDictionary(
  {
    titles: {
      進撃の巨人: { slug: 'attack-on-titan', aliases: ['shingeki-no-kyojin', 'ヒロアカ'] },
      ワンピース: 'one-piece',
    },
  },
  {
    titles: {
      進撃の巨人: { slug: 'attack-on-titan' }, // 手書きと同じ slug は手書きを使う
      ゴールデンカムイ: { slug: 'golden-kamuy' },
    },
  },
);

describe('buildTitleDictionary', () => {
  it('手書きと自動生成をまとめ、同じ slug は手書きを使う', () => {
    expect(dictionary.get('attack-on-titan')).toEqual({
      slug: 'attack-on-titan',
      name: '進撃の巨人',
      aliases: ['shingeki-no-kyojin', 'ヒロアカ'],
    });
    expect(dictionary.get('one-piece')).toEqual({ slug: 'one-piece', name: 'ワンピース', aliases: [] });
    expect(dictionary.get('golden-kamuy')?.name).toBe('ゴールデンカムイ');
  });
});

describe('planTitleAdditions', () => {
  it('DB に無く辞書にある作品を作る (別名は正規化し、DB の別名と重なる物は入れない)', () => {
    const plan = planTitleAdditions(
      [article(['attack-on-titan', 'my-hero-academia']), article(['attack-on-titan'])],
      snapshot(),
      dictionary,
    );
    expect(plan.titles).toEqual([{ slug: 'attack-on-titan', name: '進撃の巨人' }]);
    expect(plan.renames).toEqual([]);
    expect(plan.titleAliases).toEqual([
      { alias: '進撃の巨人', titleSlug: 'attack-on-titan' },
      { alias: 'shingeki-no-kyojin', titleSlug: 'attack-on-titan' },
    ]);
  });

  it('辞書に無い作品と、DB の別名で当たる作品は作らない', () => {
    const plan = planTitleAdditions([article(['unknown-work', 'boku-no-hero-academia'])], snapshot(), dictionary);
    expect(plan).toEqual({ titles: [], renames: [], titleAliases: [] });
  });

  it('辞書の別名にある旧い slug の作品が DB にあれば、作らずに改名する', () => {
    const plan = planTitleAdditions(
      [article(['attack-on-titan'])],
      snapshot({ titleIdBySlug: new Map([['my-hero-academia', 1], ['shingeki-no-kyojin', 2]]) }),
      dictionary,
    );
    expect(plan.titles).toEqual([]);
    expect(plan.renames).toEqual([{ from: 'shingeki-no-kyojin', to: 'attack-on-titan' }]);
    expect(plan.titleAliases).toContainEqual({ alias: 'shingeki-no-kyojin', titleSlug: 'attack-on-titan' });
  });
});

describe('collectTitleMedia', () => {
  it('記事の title_media を作品ごとに和集合にし (順を保つ)、別名の slug でも引く', () => {
    const media = collectTitleMedia(
      [
        article(['my-hero-academia'], { 'my-hero-academia': ['manga'] }),
        article(['boku-no-hero-academia'], { 'boku-no-hero-academia': ['anime', 'manga'] }),
      ],
      snapshot(),
    );
    expect(media).toEqual(new Map([[1, ['manga', 'anime']]]));
  });

  it('DB に無い作品の slug は飛ばす', () => {
    expect(collectTitleMedia([article(['x'], { x: ['game'] })], snapshot())).toEqual(new Map());
  });
});
