/**
 * マスタ YAML → seed 実行計画のビルダー (Layer 1 純粋関数)
 *
 * 入力は revolution-templates の 2 ファイルをパースしたオブジェクト:
 * - `title-romaji-mapping.yaml` → titles / title_aliases
 * - `venue-master.yaml`         → venues / venue_aliases
 *
 * DB へは書かず、**upsert すべき行と検出した問題だけ**を返す。
 * 実際の書き込みは `scripts/seed-masters.ts` (Layer 2 境界) が行う。
 *
 * naming doc (`one-more-time/docs/schema/revolution-naming-yaml.md`) §3 ★ の 3 帰結を実装:
 * 1. 正規化で一致する alias は 1 行に集約する (エラーにしない)
 * 2. `name` の正規化形も alias に入れる (正式名でも引けるように)
 * 3. 別エンティティ間で alias が衝突したら seed を止める (collisions として返す)
 */
import { TITLE_MEDIA_VALUES, TitleMediaEnum, type TitleMedia } from '@revolution/schemas/media-type';
import { TITLE_KIND_VALUES, TITLE_SLUG_REGEX } from '@revolution/schemas/title';
import { VENUE_SLUG_REGEX } from '@revolution/schemas/venue';

import { normalizeAlias } from './normalize-alias';

// kind / slug の許容値は shared/schemas/{title,venue}.ts の真実源を import する
// (PR #328 レビュー指摘: 再定義すると DB CHECK / zod / 本ファイルの 3 箇所同期が必要になる)
export type TitleKind = (typeof TITLE_KIND_VALUES)[number];

export interface TitleEntryYaml {
  slug: string;
  kind?: string;
  /** 作品の媒体 (手書き)。あれば DB の媒体をこの値で固定する (2026-11-30) */
  media?: string[];
  english_title?: string;
  aliases?: string[];
  short_title?: string;
}

export interface TitleRomajiYaml {
  titles: Record<string, string | TitleEntryYaml>;
}

export interface VenueEntryYaml {
  slug: string;
  prefecture?: string;
  city?: string;
  address?: string;
  aliases?: string[];
}

export interface VenueMasterYaml {
  venues: Record<string, VenueEntryYaml>;
}

export interface SeedPlan {
  /**
   * media: 手書きの media があればその値 (mediaLocked = true、DB を置き換える)。無ければ kind から写した値
   * (mediaLocked = false、DB の媒体に和集合で足す)
   */
  titles: Array<{ slug: string; name: string; kind: TitleKind | null; media: TitleMedia[]; mediaLocked: boolean }>;
  /** alias は正規化済み。titleSlug で titles 行と結ぶ (id は upsert 後に解決)。 */
  titleAliases: Array<{ alias: string; titleSlug: string }>;
  venues: Array<{
    slug: string;
    name: string;
    prefecture: string | null;
    city: string | null;
    address: string | null;
  }>;
  venueAliases: Array<{ alias: string; venueSlug: string }>;
  /**
   * slug を変えた作品の改名の候補。辞書は旧 slug を slug の形の alias に残すので、
   * DB にその旧 slug の行があれば、insert ではなく改名する (`planTitleRenames`)。
   */
  titleRenameCandidates: Array<{ slug: string; oldSlugs: string[]; names: string[] }>;
  /** 別エンティティ間の alias 衝突。1 件でもあれば seed を実行してはいけない。 */
  collisions: Array<{ table: 'title_aliases' | 'venue_aliases'; alias: string; slugs: string[] }>;
  /** slug 形式違反・kind 不正など。1 件でもあれば seed を実行してはいけない。 */
  errors: string[];
}

/** kind (1 値の旧い種別) → 媒体。other は媒体を持たない */
export function mediaOfKind(kind: TitleKind | null): TitleMedia[] {
  return kind === null || kind === 'other' ? [] : [kind];
}

function isTitleKind(value: string): value is TitleKind {
  return (TITLE_KIND_VALUES as readonly string[]).includes(value);
}

/**
 * alias 集合を構築する共通処理。
 * `aliasToSlug` に既存の割当があり slug が異なれば衝突として記録する。
 */
function collectAliases(
  sourceStrings: string[],
  slug: string,
  aliasToSlug: Map<string, string>,
): { aliases: string[]; collisions: Map<string, Set<string>> } {
  const aliases: string[] = [];
  const collisions = new Map<string, Set<string>>();

  for (const raw of sourceStrings) {
    const normalized = normalizeAlias(raw);
    if (normalized === '') continue;

    const existing = aliasToSlug.get(normalized);
    if (existing === undefined) {
      aliasToSlug.set(normalized, slug);
      aliases.push(normalized);
    } else if (existing !== slug) {
      const set = collisions.get(normalized) ?? new Set([existing]);
      set.add(slug);
      collisions.set(normalized, set);
    }
    // existing === slug は帰結 1 (同一エンティティ内の集約) — 何もしない
  }

  return { aliases, collisions };
}

export function buildMasterSeed(
  titleYaml: TitleRomajiYaml,
  venueYaml: VenueMasterYaml,
  /** 自動生成の辞書。そこで作品として定義されている slug を、改名・統合の旧 slug から除くために使う */
  generatedTitleYaml?: TitleRomajiYaml,
): SeedPlan {
  const plan: SeedPlan = {
    titles: [],
    titleAliases: [],
    venues: [],
    venueAliases: [],
    titleRenameCandidates: [],
    collisions: [],
    errors: [],
  };

  // --- titles: kind か media を持つ手書きのエントリが seed 対象。それ以外の作品は、記事に出てきた時に
  // 取り込みが辞書から作る (2026-11-30) ---
  const titleAliasToSlug = new Map<string, string>();
  for (const [name, entry] of Object.entries(titleYaml.titles)) {
    if (typeof entry === 'string' || (entry.kind === undefined && entry.media === undefined)) continue;

    if (entry.kind !== undefined && !isTitleKind(entry.kind)) {
      plan.errors.push(
        `titles["${name}"]: kind "${entry.kind}" は許容値 (${TITLE_KIND_VALUES.join('/')}) 外`,
      );
      continue;
    }
    const invalidMedia = (entry.media ?? []).filter((value) => !TitleMediaEnum.safeParse(value).success);
    if (entry.media !== undefined && (entry.media.length === 0 || invalidMedia.length > 0)) {
      plan.errors.push(
        `titles["${name}"]: media は ${TITLE_MEDIA_VALUES.join('/')} から 1 つ以上 (不正: ${invalidMedia.join(', ') || '空'})`,
      );
      continue;
    }
    if (!TITLE_SLUG_REGEX.test(entry.slug)) {
      plan.errors.push(`titles["${name}"]: slug "${entry.slug}" が形式違反`);
      continue;
    }

    const kind = entry.kind ?? null;
    plan.titles.push({
      slug: entry.slug,
      name,
      kind,
      media: entry.media !== undefined ? [...new Set(entry.media as TitleMedia[])] : mediaOfKind(kind),
      mediaLocked: entry.media !== undefined,
    });
    const allNames = [name, ...(entry.aliases ?? [])];
    const oldSlugs = (entry.aliases ?? []).filter((alias) => TITLE_SLUG_REGEX.test(alias) && alias !== entry.slug);
    if (oldSlugs.length > 0) {
      const names = allNames.map(normalizeAlias).filter((n) => n !== '');
      plan.titleRenameCandidates.push({ slug: entry.slug, oldSlugs, names });
    }

    const { aliases, collisions } = collectAliases(
      allNames,
      entry.slug,
      titleAliasToSlug,
    );
    plan.titleAliases.push(...aliases.map((alias) => ({ alias, titleSlug: entry.slug })));
    for (const [alias, slugs] of collisions) {
      plan.collisions.push({ table: 'title_aliases', alias, slugs: [...slugs] });
    }
  }

  // 改名・統合の候補から、辞書 (手書き・自動生成) で作品として定義されている slug を除く。辞書にまだ自分の項目がある
  // 作品の行を、改名で奪ったり統合で消したりしないため (取り込みの planTitleAdditions の `!dictionary.has(alias)` と同じ)
  const dictionarySlugs = new Set(
    [titleYaml, generatedTitleYaml].flatMap((yaml) =>
      Object.values(yaml?.titles ?? {}).map((entry) => (typeof entry === 'string' ? entry : entry.slug)),
    ),
  );
  plan.titleRenameCandidates = plan.titleRenameCandidates
    .map((c) => ({ ...c, oldSlugs: c.oldSlugs.filter((old) => !dictionarySlugs.has(old)) }))
    .filter((c) => c.oldSlugs.length > 0);

  // --- venues: 全エントリが seed 対象 ---
  const venueAliasToSlug = new Map<string, string>();
  for (const [name, entry] of Object.entries(venueYaml.venues)) {
    if (!VENUE_SLUG_REGEX.test(entry.slug)) {
      plan.errors.push(`venues["${name}"]: slug "${entry.slug}" が形式違反`);
      continue;
    }

    plan.venues.push({
      slug: entry.slug,
      name,
      prefecture: entry.prefecture ?? null,
      city: entry.city ?? null,
      address: entry.address ?? null,
    });

    const { aliases, collisions } = collectAliases(
      [name, ...(entry.aliases ?? [])],
      entry.slug,
      venueAliasToSlug,
    );
    plan.venueAliases.push(...aliases.map((alias) => ({ alias, venueSlug: entry.slug })));
    for (const [alias, slugs] of collisions) {
      plan.collisions.push({ table: 'venue_aliases', alias, slugs: [...slugs] });
    }
  }

  // slug の重複 (同一 slug が別 name で定義) も seed 不能として検出する
  for (const [table, rows] of [
    ['titles', plan.titles.map((t) => t.slug)],
    ['venues', plan.venues.map((v) => v.slug)],
  ] as const) {
    const seen = new Set<string>();
    for (const slug of rows) {
      if (seen.has(slug)) plan.errors.push(`${table}: slug "${slug}" が複数エントリで重複`);
      seen.add(slug);
    }
  }

  return plan;
}

export interface TitleRenamePlan {
  renames: Array<{ from: string; to: string }>;
  /**
   * 親の作品にまとめる行 (2026-12-02、シリーズは親の slug)。DB の from の行の企画の結び付きと別名を into へ移し、
   * from の行を消す (`mergeTitleInto`)。改名の後に行う。fromName は計画を作った時に DB から読んだ子の作品名
   * (DB の関数が、まとめる直前の行と同じかを確かめる)
   */
  merges: Array<{ from: string; fromName: string; into: string }>;
  /** 1 件でもあれば seed を実行してはいけない (作品名が違う行や、同じ旧 slug を 2 つの作品が使う時など。人手で解決する) */
  errors: string[];
}

/**
 * DB の titles と照らして、改名する行とまとめる行を決める (Layer 1)。
 *
 * - DB にある旧 slug の行は、どれも作品名 (`name`) が、この作品の名前か別名 (正規化して) と同じときだけ扱う。
 *   1 つでも違えば、この作品は何もせずに止める
 *   (別名のローマ字がたまたまほかの作品の行の slug と同じだったときに、その行を奪わないため)
 * - 新しい slug が DB に無ければ、旧 slug の行の 1 つ目を改名し、残りはその行にまとめる
 * - 新しい slug が DB にあれば、旧 slug の行をすべてその行にまとめる (シリーズを親にまとめた時。2026-12-02)
 * - 同じ旧 slug を 2 つの作品が使おうとしたら止める
 * - 改名で残す行は、作品名がこの作品の名前と同じ行を優先する。無ければ別名の順
 *
 * 子の作品を親にまとめるのは seed だけ (取り込みは旧 slug の行を 1 つ改名するだけで、統合はしない)。
 * そのため、DB に子の行が 2 つ以上ある親や、親の行が既にある親は、seed の対象 (手書きの辞書で kind か media がある作品)
 * にする (2026-12-02)
 *
 * @param existing DB の titles の slug → name
 */
export function planTitleRenames(
  candidates: SeedPlan['titleRenameCandidates'],
  existing: ReadonlyMap<string, string>,
): TitleRenamePlan {
  const plan: TitleRenamePlan = { renames: [], merges: [], errors: [] };
  const claimed = new Map<string, string>();
  for (const { slug, oldSlugs, names } of candidates) {
    const present = oldSlugs.filter((old) => existing.has(old));
    if (present.length === 0) continue;
    const mismatched = present.filter((old) => !names.includes(normalizeAlias(existing.get(old)!)));
    for (const old of mismatched) {
      plan.errors.push(`titles: 旧 slug "${old}" の行の作品名「${existing.get(old)}」が、"${slug}" の作品名・別名と違う`);
    }
    const taken = present.filter((old) => claimed.has(old));
    for (const old of taken) {
      plan.errors.push(`titles: 旧 slug "${old}" を "${claimed.get(old)}" と "${slug}" の両方が使おうとしている`);
    }
    if (mismatched.length > 0 || taken.length > 0) continue;

    for (const old of present) claimed.set(old, slug);
    // 改名で残す行は、作品名がこの作品の名前 (names の先頭) と同じ行を先にする (続編の行を親の行として残さないため)
    const [first, ...rest] = [...present].sort(
      (a, b) =>
        Number(normalizeAlias(existing.get(b)!) === names[0]) - Number(normalizeAlias(existing.get(a)!) === names[0]),
    );
    const merge = (from: string) => ({ from, fromName: existing.get(from)!, into: slug });
    if (existing.has(slug)) plan.merges.push(merge(first));
    else plan.renames.push({ from: first, to: slug });
    plan.merges.push(...rest.map(merge));
  }
  return plan;
}
