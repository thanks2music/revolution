import { describe, expect, it } from '@jest/globals';

import {
  buildMasterSeed,
  planTitleRenames,
  type TitleRomajiYaml,
  type VenueMasterYaml,
} from '@/lib/ingest/build-master-seed';

const emptyVenues: VenueMasterYaml = { venues: {} };
const emptyTitles: TitleRomajiYaml = { titles: {} };

describe('buildMasterSeed', () => {
  it('kind か media を持つ TitleEntry だけを titles の seed 対象にする', () => {
    const plan = buildMasterSeed(
      {
        titles: {
          呪術廻戦: { slug: 'jujutsu-kaisen', kind: 'manga' },
          ハイキュー: { slug: 'haikyu' }, // kind 無し → 対象外
          '真・侍伝 YAIBA': 'yaiba', // string 形式 (v1.0) → 対象外
        },
      },
      emptyVenues,
    );

    expect(plan.titles).toEqual([
      { slug: 'jujutsu-kaisen', name: '呪術廻戦', kind: 'manga', media: ['manga'], mediaLocked: false },
    ]);
    expect(plan.errors).toEqual([]);
  });

  it('name の正規化形と aliases の正規化形を title_aliases に入れる (帰結 2)', () => {
    const plan = buildMasterSeed(
      {
        titles: {
          名探偵コナン: {
            slug: 'detective-conan',
            kind: 'manga',
            aliases: ['コナン', 'meitantei-conan'],
          },
        },
      },
      emptyVenues,
    );

    expect(plan.titleAliases).toEqual([
      { alias: '名探偵コナン', titleSlug: 'detective-conan' },
      { alias: 'コナン', titleSlug: 'detective-conan' },
      { alias: 'meitantei-conan', titleSlug: 'detective-conan' },
    ]);
  });

  it('正規化で同一キーに寄る alias は 1 行に集約する (帰結 1、エラーにしない)', () => {
    const plan = buildMasterSeed(emptyTitles, {
      venues: {
        'スイーツパラダイス 池袋店': {
          slug: 'sweets-paradise-ikebukuro',
          aliases: ['スイーツパラダイス池袋店'], // 空白違いのみ → name の正規化形と同一
        },
      },
    });

    expect(plan.venueAliases).toEqual([
      { alias: 'スイーツパラダイス池袋店', venueSlug: 'sweets-paradise-ikebukuro' },
    ]);
    expect(plan.collisions).toEqual([]);
  });

  it('別エンティティ間の alias 衝突を検出する (帰結 3、seed 停止条件)', () => {
    const plan = buildMasterSeed(
      {
        titles: {
          作品A: { slug: 'work-a', kind: 'other', aliases: ['かぶるやつ'] },
          作品B: { slug: 'work-b', kind: 'other', aliases: ['かぶるやつ'] },
        },
      },
      emptyVenues,
    );

    expect(plan.collisions).toEqual([
      { table: 'title_aliases', alias: 'かぶるやつ', slugs: ['work-a', 'work-b'] },
    ]);
  });

  it('title と venue の alias は別テーブルなので同じ文字列でも衝突にしない', () => {
    const plan = buildMasterSeed(
      { titles: { ポチャッコ: { slug: 'pochacco', kind: 'other' } } },
      { venues: { ポチャッコ: { slug: 'pochacco-cafe' } } },
    );

    expect(plan.collisions).toEqual([]);
  });

  it('venues は全エントリを seed 対象にし、所在地の欠落は null で埋める', () => {
    const plan = buildMasterSeed(emptyTitles, {
      venues: {
        'Cafe Fan Base': {
          slug: 'cafe-fan-base',
          prefecture: '神奈川県',
          city: '横浜市西区',
        },
      },
    });

    expect(plan.venues).toEqual([
      {
        slug: 'cafe-fan-base',
        name: 'Cafe Fan Base',
        prefecture: '神奈川県',
        city: '横浜市西区',
        address: null,
      },
    ]);
  });

  it('手書きの media は固定 (mediaLocked)、kind だけなら kind から写す (other は媒体なし)', () => {
    const plan = buildMasterSeed(
      {
        titles: {
          僕のヒーローアカデミア: { slug: 'my-hero-academia', kind: 'manga', media: ['manga', 'anime', 'manga'] },
          ドズル社: { slug: 'dozle', media: ['youtuber'] },
          ポチャッコ: { slug: 'pochacco', kind: 'other' },
        },
      },
      { venues: {} },
    );
    expect(plan.errors).toEqual([]);
    expect(plan.titles).toEqual([
      { slug: 'my-hero-academia', name: '僕のヒーローアカデミア', kind: 'manga', media: ['manga', 'anime'], mediaLocked: true },
      { slug: 'dozle', name: 'ドズル社', kind: null, media: ['youtuber'], mediaLocked: true },
      { slug: 'pochacco', name: 'ポチャッコ', kind: 'other', media: [], mediaLocked: false },
    ]);
  });

  it('media の不正値と空の media を errors に集める', () => {
    const plan = buildMasterSeed(
      { titles: { 作品D: { slug: 'work-d', media: ['anime', 'other'] }, 作品E: { slug: 'work-e', media: [] } } },
      { venues: {} },
    );
    expect(plan.titles).toEqual([]);
    expect(plan.errors).toHaveLength(2);
    expect(plan.errors[0]).toContain('不正: other');
    expect(plan.errors[1]).toContain('不正: 空');
  });

  it('kind の不正値と slug の形式違反を errors に集める (seed 停止条件)', () => {
    const plan = buildMasterSeed(
      { titles: { 作品C: { slug: 'work-c', kind: 'movie' } } }, // CHECK 外の kind
      { venues: { 会場X: { slug: 'Bad_Slug' } } },
    );

    expect(plan.errors).toHaveLength(2);
    expect(plan.errors[0]).toContain('kind "movie"');
    expect(plan.errors[1]).toContain('slug "Bad_Slug"');
    expect(plan.titles).toEqual([]);
    expect(plan.venues).toEqual([]);
  });

  it('同一 slug が複数エントリで定義されたら errors に集める', () => {
    const plan = buildMasterSeed(emptyTitles, {
      venues: {
        会場1: { slug: 'same-slug' },
        会場2: { slug: 'same-slug' },
      },
    });

    expect(plan.errors).toEqual(['venues: slug "same-slug" が複数エントリで重複']);
  });
});

describe('titles の改名 (辞書で slug を変えた作品)', () => {
  it('辞書 (手書きの seed しない作品・自動生成) で作品として定義されている slug は、改名・統合の候補から除く', () => {
    const plan = buildMasterSeed(
      {
        titles: {
          親: { slug: 'parent', kind: 'manga', aliases: ['child-old', 'child-hand', 'child-generated'] },
          手書きの子: { slug: 'child-hand' },
        },
      },
      emptyVenues,
      { titles: { 生成の子: { slug: 'child-generated' } } },
    );
    expect(plan.titleRenameCandidates).toEqual([
      { slug: 'parent', oldSlugs: ['child-old'], names: ['親', 'child-old', 'child-hand', 'child-generated'] },
    ]);
  });

  it('slug の形の alias を改名の候補にする (日本語の alias と、seed するほかの作品の slug は除く)', () => {
    const plan = buildMasterSeed(
      {
        titles: {
          作品A: { slug: 'work-a-new', kind: 'manga', aliases: ['作品A別名', 'work-a-old', 'work-b'] },
          作品B: { slug: 'work-b', kind: 'manga' },
          作品C: { slug: 'work-c', kind: 'other' },
        },
      },
      emptyVenues,
    );
    expect(plan.titleRenameCandidates).toEqual([
      { slug: 'work-a-new', oldSlugs: ['work-a-old'], names: ['作品a', '作品a別名', 'work-a-old', 'work-b'] },
    ]);
  });

  const a = { slug: 'work-a-new', oldSlugs: ['work-a-old', 'romaji-a'], names: ['作品a'] };

  it('新しい slug が DB に無く、旧 slug の行 (作品名が同じ) が DB にあれば改名する', () => {
    expect(planTitleRenames([a], new Map([['work-a-old', '作品A'], ['work-c', '作品C']]))).toEqual({
      renames: [{ from: 'work-a-old', to: 'work-a-new' }],
      merges: [],
      errors: [],
    });
  });

  it('旧 slug の行の作品名が違えば改名せずに止める (ほかの作品の行を奪わない)', () => {
    const result = planTitleRenames([a], new Map([['romaji-a', '別の作品']]));
    expect(result.renames).toEqual([]);
    expect(result.merges).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });

  it('改名済み (新しい slug だけが DB にある) なら何もしない', () => {
    expect(planTitleRenames([a], new Map([['work-a-new', '作品A']]))).toEqual({ renames: [], merges: [], errors: [] });
  });

  it('新しい slug の行が既にあれば、旧 slug の行をすべてその行にまとめる (シリーズを親にまとめた時)', () => {
    const series = { slug: 'parent', oldSlugs: ['child-a', 'child-b', 'child-c'], names: ['親', '子a', '子b', '子c'] };
    expect(
      planTitleRenames([series], new Map([['parent', '親'], ['child-a', '子A'], ['child-c', '子C']])),
    ).toEqual({
      renames: [],
      merges: [
        { from: 'child-a', fromName: '子A', into: 'parent' },
        { from: 'child-c', fromName: '子C', into: 'parent' },
      ],
      errors: [],
    });
  });

  it('新しい slug の行が無く、旧 slug の行が 2 つ以上あれば、1 つ目を改名して残りをまとめる', () => {
    expect(planTitleRenames([a], new Map([['work-a-old', '作品A'], ['romaji-a', '作品A']]))).toEqual({
      renames: [{ from: 'work-a-old', to: 'work-a-new' }],
      merges: [{ from: 'romaji-a', fromName: '作品A', into: 'work-a-new' }],
      errors: [],
    });
  });

  it('改名で残す行は、作品名がこの作品の名前と同じ行を優先する (続編の行を親の行として残さない)', () => {
    const series = { slug: 'parent-new', oldSlugs: ['sequel', 'parent-old'], names: ['親', '続編'] };
    expect(planTitleRenames([series], new Map([['sequel', '続編'], ['parent-old', '親']]))).toEqual({
      renames: [{ from: 'parent-old', to: 'parent-new' }],
      merges: [{ from: 'sequel', fromName: '続編', into: 'parent-new' }],
      errors: [],
    });
  });

  it('旧 slug の行の 1 つでも作品名が違えば、その作品は改名も統合もせずに止める', () => {
    const result = planTitleRenames(
      [a],
      new Map([['work-a-new', '作品A'], ['work-a-old', '作品A'], ['romaji-a', '別の作品']]),
    );
    expect(result.renames).toEqual([]);
    expect(result.merges).toEqual([]);
    expect(result.errors).toEqual([expect.stringContaining('romaji-a')]);
  });

  it('同じ旧 slug を 2 つの作品が使おうとしたら止める', () => {
    const result = planTitleRenames(
      [
        { slug: 'work-a-new', oldSlugs: ['shared-old'], names: ['作品a'] },
        { slug: 'work-b-new', oldSlugs: ['shared-old'], names: ['作品a'] },
      ],
      new Map([['shared-old', '作品A']]),
    );
    expect(result.renames).toEqual([{ from: 'shared-old', to: 'work-a-new' }]);
    expect(result.merges).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });
});
