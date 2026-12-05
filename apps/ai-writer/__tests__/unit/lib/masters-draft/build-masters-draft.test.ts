/**
 * build-masters-draft (Layer 1): 下書きを templates の YAML の書き足しと PR の文面にする
 *
 * YAML は架空の作品・会場・ブランドの fixture (実際の一覧は private repo にある)。
 */
import { describe, expect, it } from '@jest/globals';
import yaml from 'js-yaml';

import {
  buildDraftEntries,
  buildDraftFiles,
  buildDraftPrText,
  dictionaryNamesOf,
  filterDraft,
  findParentCandidate,
  insertIntoTopLevelMap,
  knownVenueAliasesOf,
  type DraftFiles,
  type MastersDraft,
} from '@/lib/masters-draft/build-masters-draft';

const FILES: DraftFiles = {
  titles: ['# 手書きの辞書', 'titles:', '  "既存作品":', '    slug: existing-work', '    aliases: ["既存の別名"]', ''].join('\n'),
  generatedTitles: ['titles:', '  "生成の作品": generated-work', ''].join('\n'),
  venues: ['venues:', '  "テストカフェ 駅前店":', '    slug: test-cafe-ekimae', '    aliases: ["テストカフェ駅前"]', ''].join('\n'),
  brands: [
    'brand_slugs:',
    '  "テストカフェ": test-cafe',
    '  # ===',
    '  # 公式サイトのホスト名 → ブランド',
    '  # ===',
    'brand_hosts:',
    '  "www.example.com": "テストカフェ"',
    '',
  ].join('\n'),
};

const CONTEXT = { eventType: 'collabo-cafe', postId: '01testpost', articleTitle: '架空作品 × テストカフェ', date: '2026-12-06' };

const DRAFT: MastersDraft = {
  works: [{ name: '新しい作品', slug: 'new-work', articleSlug: 'llm-new-work', parentCandidate: null }],
  venues: [
    { label: 'テストカフェ 港店', name: 'テストカフェ 港店', slug: 'test-cafe-minato', brand: { kind: 'known', name: 'テストカフェ', slug: 'test-cafe' }, prefecture: '東京都' },
    { label: 'NEW BRAND 海浜店', name: 'NEW BRAND 海浜店', slug: 'new-brand-kaihin', brand: { kind: 'new', name: 'NEW BRAND', slug: 'new-brand' }, prefecture: null },
  ],
  unpairedSlugs: [],
};

describe('insertIntoTopLevelMap', () => {
  it('次の一番上のキーの説明のコメントより前に足す', () => {
    const text = insertIntoTopLevelMap(FILES.brands, 'brand_slugs', ['  "NEW BRAND": new-brand']);
    const parsed = yaml.load(text) as { brand_slugs: Record<string, string>; brand_hosts: Record<string, string> };
    expect(parsed.brand_slugs).toEqual({ テストカフェ: 'test-cafe', 'NEW BRAND': 'new-brand' });
    expect(parsed.brand_hosts).toEqual({ 'www.example.com': 'テストカフェ' });
    expect(text.indexOf('"NEW BRAND"')).toBeLessThan(text.indexOf('# 公式サイトのホスト名'));
  });

  it('最後のキーならファイルの終わりに足す', () => {
    const text = insertIntoTopLevelMap(FILES.venues, 'venues', ['  "新会場":', '    slug: new-venue']);
    expect(Object.keys((yaml.load(text) as { venues: object }).venues)).toEqual(['テストカフェ 駅前店', '新会場']);
  });

  it('キーが無ければ例外', () => {
    expect(() => insertIntoTopLevelMap(FILES.venues, 'nothing', ['  a: b'])).toThrow('nothing');
  });
});

describe('filterDraft', () => {
  it('main にある作品・会場を除く (名前と別名を正規化して比べる)', () => {
    const filtered = filterDraft(
      {
        ...DRAFT,
        works: [{ name: '既存の 別名', slug: 'x', articleSlug: null, parentCandidate: null }, ...DRAFT.works],
        venues: [{ ...DRAFT.venues[0]!, name: 'テストカフェ駅前' }, ...DRAFT.venues],
      },
      FILES,
      [],
    );
    expect(filtered.works.map((work) => work.name)).toEqual(['新しい作品']);
    expect(filtered.venues.map((venue) => venue.name)).toEqual(['テストカフェ 港店', 'NEW BRAND 海浜店']);
  });

  it('開いている別の下書きの PR にある物も除き、そこで足したブランドは足さない', () => {
    const openDraft: DraftFiles = {
      ...FILES,
      titles: `${FILES.titles}  "新しい作品":\n    slug: new-work\n`,
      brands: FILES.brands.replace('brand_hosts:', '  "NEW BRAND": new-brand\nbrand_hosts:'),
    };
    const filtered = filterDraft(DRAFT, FILES, [openDraft]);
    expect(filtered.works).toEqual([]);
    expect(filtered.venues.find((venue) => venue.name === 'NEW BRAND 海浜店')?.brand.kind).toBe('known');
  });

  it('既存の作品の slug の形の別名 (旧い slug) とも重ならないようにする', () => {
    const files = { ...FILES, titles: FILES.titles.replace('aliases: ["既存の別名"]', 'aliases: ["既存の別名", "old-existing"]') };
    const filtered = filterDraft({ ...DRAFT, works: [{ ...DRAFT.works[0]!, slug: 'old-existing' }] }, files, []);
    expect(filtered.works[0]?.slug).toBe('old-existing-2');
  });

  it('新しいブランドが既に登録されていれば、登録済みの slug で会場の slug を作り直す', () => {
    const brands = FILES.brands.replace('brand_hosts:', '  "NEW BRAND": registered-brand\nbrand_hosts:');
    const filtered = filterDraft(DRAFT, { ...FILES, brands }, []);
    const venue = filtered.venues.find((v) => v.name === 'NEW BRAND 海浜店')!;
    expect(venue.brand).toEqual({ kind: 'known', name: 'NEW BRAND', slug: 'registered-brand' });
    expect(venue.slug).toBe('registered-brand-kaihin');
  });

  it('slug が既存と重なれば番号を付け、それを返す', () => {
    const filtered = filterDraft({ ...DRAFT, works: [{ ...DRAFT.works[0]!, slug: 'existing-work' }] }, FILES, []);
    expect(filtered.works[0]?.slug).toBe('existing-work-2');
    expect(filtered.renamedSlugs).toEqual([{ from: 'existing-work', to: 'existing-work-2' }]);
  });
});

describe('buildDraftEntries / buildDraftFiles', () => {
  it('作品は記事の slug を別名に、会場は slug だけ、新しいブランドは brand_slugs に足す (足した後も YAML として読める)', () => {
    const files = buildDraftFiles(buildDraftEntries(filterDraft(DRAFT, FILES, []), CONTEXT), FILES);
    const titles = yaml.load(files.titles!) as { titles: Record<string, unknown> };
    expect(titles.titles['新しい作品']).toEqual({ slug: 'new-work', aliases: ['llm-new-work'] });
    const venues = yaml.load(files.venues!) as { venues: Record<string, unknown> };
    expect(venues.venues['テストカフェ 港店']).toEqual({ slug: 'test-cafe-minato', prefecture: '東京都' });
    expect(venues.venues['NEW BRAND 海浜店']).toEqual({ slug: 'new-brand-kaihin' });
    const brands = yaml.load(files.brands!) as { brand_slugs: Record<string, string> };
    expect(brands.brand_slugs['NEW BRAND']).toBe('new-brand');
    expect(files.titles).toContain('# 下書き (AI ライター 2026-12-06、記事 collabo-cafe/01testpost)');
    // 数字だけの slug も文字列で読める (引用符で囲む)
    const numeric = buildDraftFiles(
      buildDraftEntries({ works: [{ ...DRAFT.works[0]!, slug: '86', articleSlug: null }], venues: [], unpairedSlugs: [], renamedSlugs: [] }, CONTEXT),
      FILES,
    );
    expect((yaml.load(numeric.titles!) as { titles: Record<string, { slug: unknown }> }).titles['新しい作品']?.slug).toBe('86');
  });

  it('記事の slug が下書きの slug と同じなら別名を書かず、足す物が無いファイルは返さない', () => {
    const entries = buildDraftEntries(
      { works: [{ ...DRAFT.works[0]!, articleSlug: 'new-work' }], venues: [], unpairedSlugs: [], renamedSlugs: [] },
      CONTEXT,
    );
    expect(entries.titles).not.toContainEqual(expect.stringContaining('aliases'));
    expect(Object.keys(entries)).toEqual(['titles']);
  });
});

describe('buildDraftPrText', () => {
  it('作品・会場・作品に結べなかった slug・重なった slug を本文に書く', () => {
    const { title, body } = buildDraftPrText(
      {
        works: [{ ...DRAFT.works[0]!, parentCandidate: '既存作品' }],
        venues: [{ label: '架空ホール', name: '架空ホール', slug: 'kaku-hall', brand: { kind: 'none' }, prefecture: null }],
        unpairedSlugs: ['llm-a'],
        renamedSlugs: [{ from: 'a', to: 'a-2' }],
      },
      CONTEXT,
    );
    expect(title).toBe('🌱 下書き: 一覧に無い作品・会場 (collabo-cafe/01testpost)');
    expect(body).toContain('| 新しい作品 | `new-work` | `llm-new-work` | 既存作品 |');
    expect(body).toContain('ブランドを決められなかった');
    expect(body).toContain('都道府県が未記入の会場があります');
    expect(body).toContain('市区町村は未記入');
    expect(body).toContain('`llm-a`');
    expect(body).toContain('`a` が既にあるため `a-2`');
  });
});

describe('findParentCandidate / dictionaryNamesOf / knownVenueAliasesOf', () => {
  it('作品名の先頭に当たる最も長い辞書の作品名を返す (自分自身は除く)', () => {
    expect(findParentCandidate('既存作品 劇場版', ['既存', '既存作品', '既存作品 劇場版'])).toBe('既存作品');
    expect(findParentCandidate('別の作品', ['既存作品'])).toBeNull();
  });

  it('手書きと自動生成の作品名、会場の名前と別名の正規化形を集める', () => {
    expect(dictionaryNamesOf(FILES)).toEqual(['既存作品', '生成の作品']);
    expect([...knownVenueAliasesOf(FILES)]).toEqual(['テストカフェ駅前店', 'テストカフェ駅前']);
  });
});
