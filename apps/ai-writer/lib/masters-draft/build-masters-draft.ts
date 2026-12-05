/**
 * 一覧に無い作品・会場の下書きを、templates の YAML の書き足しと PR の文面にする (Layer 1、純粋関数。2026-12-06)。
 *
 * - 作品は手書きの辞書 (`title-romaji-mapping.yaml`) の `titles` に足す (自動生成の辞書は取り込みのたびに作り直されるため)。
 *   media は書かない (記事から貯まる)。記事の slug が下書きの slug と違えば別名に入れる
 * - 会場は `venue-master.yaml` の `venues` に足す。都道府県は記事の都道府県が 1 つに決まる時だけ書く。市区町村は書かない
 * - 新しいブランドは `brand-slugs.yaml` の `brand_slugs` に足す
 * - main の今のファイルに既にある物と、開いている別の下書きの PR にある物は足さない。slug が既存と重なる時は
 *   `-2` から番号を付けて避け、PR の本文で知らせる
 */
import yaml from 'js-yaml';

import { normalizeAlias } from '@revolution/schemas/normalize-alias';
import { TITLE_SLUG_REGEX } from '@revolution/schemas/title';

export interface DraftWork {
  name: string;
  slug: string;
  articleSlug: string | null;
  /** 辞書の作品名のうち、この作品名の先頭に当たる最も長い物 (続編らしい時の親の候補) */
  parentCandidate: string | null;
}

export type ResolvedDraftBrand =
  | { kind: 'known'; name: string; slug: string }
  | { kind: 'new'; name: string; slug: string }
  | { kind: 'none' };

export interface DraftVenue {
  label: string;
  name: string;
  slug: string;
  brand: ResolvedDraftBrand;
  /** 都道府県 (決まらなければ null。templates の検証が必須にしているので、BOSS が足すまで CI が通らない) */
  prefecture: string | null;
}

export interface MastersDraft {
  works: DraftWork[];
  venues: DraftVenue[];
  unpairedSlugs: string[];
}

/** main の今のファイル (と、開いている下書きの PR のファイル) の中身 */
export interface DraftFiles {
  titles: string;
  /** 自動生成の辞書 (足し先ではないが、既にある作品を除くのに使う) */
  generatedTitles: string;
  venues: string;
  brands: string;
}

export const DRAFT_FILE_PATHS = {
  titles: 'ai-writer/config/title-romaji-mapping.yaml',
  generatedTitles: 'ai-writer/config/title-romaji-mapping.generated.yaml',
  venues: 'ai-writer/config/venue-master.yaml',
  brands: 'ai-writer/config/brand-slugs.yaml',
} as const;

const PARENT_MIN_LENGTH = 2;

/** 辞書の作品名のうち、name の先頭に当たる最も長い物 (name 自身は除く) */
export function findParentCandidate(name: string, dictionaryNames: Iterable<string>): string | null {
  let best: string | null = null;
  for (const candidate of dictionaryNames) {
    if (candidate.length < PARENT_MIN_LENGTH || candidate === name || !name.startsWith(candidate)) continue;
    if (best === null || candidate.length > best.length) best = candidate;
  }
  return best;
}

type YamlMap = Record<string, unknown>;

function mapOf(text: string, key: string): YamlMap {
  const parsed = yaml.load(text) as Record<string, unknown> | null;
  const value = parsed?.[key];
  return value !== null && typeof value === 'object' ? (value as YamlMap) : {};
}

function slugOfEntry(entry: unknown): string | null {
  if (typeof entry === 'string') return entry;
  if (entry !== null && typeof entry === 'object' && typeof (entry as { slug?: unknown }).slug === 'string') {
    return (entry as { slug: string }).slug;
  }
  return null;
}

/** エントリの名前 (キー) と別名 */
function namesOfEntry(name: string, entry: unknown): string[] {
  const aliases = entry !== null && typeof entry === 'object' ? (entry as { aliases?: unknown }).aliases : undefined;
  return [name, ...(Array.isArray(aliases) ? aliases.filter((alias): alias is string => typeof alias === 'string') : [])];
}

/** 既にある名前 (正規化形) と slug */
interface Existing {
  titleNames: Set<string>;
  titleSlugs: Set<string>;
  venueNames: Set<string>;
  venueSlugs: Set<string>;
  /** ブランド名の正規化形 → 登録済みの slug */
  brandSlugs: Map<string, string>;
}

function collectExisting(files: readonly DraftFiles[]): Existing {
  const existing: Existing = {
    titleNames: new Set(),
    titleSlugs: new Set(),
    venueNames: new Set(),
    venueSlugs: new Set(),
    brandSlugs: new Map(),
  };
  for (const file of files) {
    for (const text of [file.titles, file.generatedTitles]) {
      for (const [name, entry] of Object.entries(mapOf(text, 'titles'))) {
        for (const alias of namesOfEntry(name, entry)) {
          existing.titleNames.add(normalizeAlias(alias));
          // slug の形の別名 (旧い slug など) も使えない slug に数える。重なると、その slug の記事が既存の作品に結ばれる
          if (TITLE_SLUG_REGEX.test(alias)) existing.titleSlugs.add(alias);
        }
        const slug = slugOfEntry(entry);
        if (slug !== null) existing.titleSlugs.add(slug);
      }
    }
    for (const [name, entry] of Object.entries(mapOf(file.venues, 'venues'))) {
      for (const alias of namesOfEntry(name, entry)) existing.venueNames.add(normalizeAlias(alias));
      const slug = slugOfEntry(entry);
      if (slug !== null) existing.venueSlugs.add(slug);
    }
    for (const [name, slug] of Object.entries(mapOf(file.brands, 'brand_slugs'))) {
      const key = normalizeAlias(name);
      if (typeof slug === 'string' && !existing.brandSlugs.has(key)) existing.brandSlugs.set(key, slug);
    }
  }
  return existing;
}

/** 会場の一覧の名前と別名の正規化形 (取り込みが venue_label を当てる集合と同じ) */
export function knownVenueAliasesOf(files: Pick<DraftFiles, 'venues'>): Set<string> {
  const known = new Set<string>();
  for (const [name, entry] of Object.entries(mapOf(files.venues, 'venues'))) {
    for (const alias of namesOfEntry(name, entry)) known.add(normalizeAlias(alias));
  }
  return known;
}

/** 辞書 (手書きと自動生成) の作品名 (親の候補を探すのに使う) */
export function dictionaryNamesOf(files: Pick<DraftFiles, 'titles' | 'generatedTitles'>): string[] {
  return [...new Set([files.titles, files.generatedTitles].flatMap((text) => Object.keys(mapOf(text, 'titles'))))];
}

function uniqueSlug(slug: string, taken: Set<string>): string {
  let candidate = slug;
  for (let n = 2; taken.has(candidate); n += 1) candidate = `${slug}-${n}`;
  taken.add(candidate);
  return candidate;
}

export interface FilteredDraft extends MastersDraft {
  /** 既存と重なったため番号を付けた slug (元の slug → 付けた後の slug) */
  renamedSlugs: Array<{ from: string; to: string }>;
}

/**
 * main と開いている下書きの PR に既にある物を除き、重なる slug に番号を付ける。
 * `current` は main の今のファイル、`openDrafts` は開いている下書きの PR のファイル
 */
export function filterDraft(draft: MastersDraft, current: DraftFiles, openDrafts: readonly DraftFiles[]): FilteredDraft {
  const existing = collectExisting([current, ...openDrafts]);
  const renamedSlugs: FilteredDraft['renamedSlugs'] = [];
  const take = (slug: string, taken: Set<string>): string => {
    const unique = uniqueSlug(slug, taken);
    if (unique !== slug) renamedSlugs.push({ from: slug, to: unique });
    return unique;
  };

  const works = draft.works
    .filter((work) => !existing.titleNames.has(normalizeAlias(work.name)))
    .map((work) => ({ ...work, slug: take(work.slug, existing.titleSlugs) }));
  const venues = draft.venues
    .filter((venue) => !existing.venueNames.has(normalizeAlias(venue.name)))
    .map((venue) => {
      // ブランドが別の下書きの PR か main で足された後なら、ブランドは足さず、登録済みの slug で会場の slug を作り直す
      const registered = venue.brand.kind === 'new' ? existing.brandSlugs.get(normalizeAlias(venue.brand.name)) : undefined;
      if (venue.brand.kind !== 'new' || registered === undefined) return { ...venue, slug: take(venue.slug, existing.venueSlugs) };
      const slug = `${registered}${venue.slug.slice(venue.brand.slug.length)}`;
      const brand: ResolvedDraftBrand = { kind: 'known', name: venue.brand.name, slug: registered };
      return { ...venue, brand, slug: take(slug, existing.venueSlugs) };
    });
  return { works, venues, unpairedSlugs: draft.unpairedSlugs, renamedSlugs };
}

/**
 * YAML の一番上の階層の map (`key:`) の最後に、lines を足す。次の一番上のキーの直前のコメントと空行は
 * そのキーの物として残す (例: brand-slugs.yaml の `brand_hosts:` の説明)
 */
export function insertIntoTopLevelMap(text: string, key: string, lines: readonly string[]): string {
  const rows = text.split('\n');
  const start = rows.findIndex((row) => row === `${key}:` || row.startsWith(`${key}: `));
  if (start === -1) throw new Error(`YAML に一番上のキー "${key}" がありません`);
  let next = rows.findIndex((row, i) => i > start && /^[^\s#]/.test(row));
  if (next === -1) next = rows.length;
  let insertAt = next;
  while (insertAt - 1 > start && /^(\s*#.*|\s*)$/.test(rows[insertAt - 1]!)) insertAt -= 1;
  // 足す前の空行は 1 つにする
  const before = rows.slice(0, insertAt);
  while (before.length > start + 1 && before[before.length - 1]!.trim() === '') before.pop();
  const after = rows.slice(insertAt);
  return [...before, '', ...lines, ...(after.length > 0 && after[0]!.trim() !== '' ? [''] : []), ...after].join('\n');
}

const quote = (value: string): string => JSON.stringify(value);

export interface DraftContext {
  eventType: string;
  postId: string;
  /** 記事のタイトル */
  articleTitle: string;
  /** YYYY-MM-DD */
  date: string;
}

type DraftTarget = 'titles' | 'venues' | 'brands';

const TOP_LEVEL_KEY: Record<DraftTarget, string> = { titles: 'titles', venues: 'venues', brands: 'brand_slugs' };

/** ファイルごとに足す行 (足す物が無いファイルは含めない) */
export function buildDraftEntries(draft: FilteredDraft, context: DraftContext): Partial<Record<DraftTarget, string[]>> {
  const comment = `  # 下書き (AI ライター ${context.date}、記事 ${context.eventType}/${context.postId})`;
  const result: Partial<Record<DraftTarget, string[]>> = {};

  if (draft.works.length > 0) {
    const lines = [comment];
    for (const work of draft.works) {
      // slug も引用符で囲む (`86` のような数字だけの slug が YAML で数に読まれないように)
      lines.push(`  ${quote(work.name)}:`, `    slug: ${quote(work.slug)}`);
      if (work.articleSlug !== null && work.articleSlug !== work.slug) {
        lines.push(`    aliases: [${quote(work.articleSlug)}]`);
      }
    }
    result.titles = lines;
  }

  if (draft.venues.length > 0) {
    const lines = [comment];
    for (const venue of draft.venues) {
      lines.push(`  ${quote(venue.name)}:`, `    slug: ${quote(venue.slug)}`);
      if (venue.prefecture !== null) lines.push(`    prefecture: ${quote(venue.prefecture)}`);
    }
    result.venues = lines;
  }

  const newBrands = new Map<string, string>();
  for (const venue of draft.venues) {
    if (venue.brand.kind === 'new' && !newBrands.has(venue.brand.name)) newBrands.set(venue.brand.name, venue.brand.slug);
  }
  if (newBrands.size > 0) result.brands = [comment, ...[...newBrands].map(([name, slug]) => `  ${quote(name)}: ${quote(slug)}`)];
  return result;
}

/** 足す先のファイルの新しい中身 (変わるファイルだけ) */
export function buildDraftFiles(
  entries: Partial<Record<DraftTarget, string[]>>,
  current: DraftFiles,
): Partial<Record<DraftTarget, string>> {
  const result: Partial<Record<DraftTarget, string>> = {};
  for (const [target, lines] of Object.entries(entries) as Array<[DraftTarget, string[]]>) {
    result[target] = insertIntoTopLevelMap(current[target], TOP_LEVEL_KEY[target], lines);
  }
  return result;
}

export function isEmptyDraft(draft: { works: readonly unknown[]; venues: readonly unknown[] }): boolean {
  return draft.works.length === 0 && draft.venues.length === 0;
}

/** 下書きの PR のタイトルと本文 (templates は private なので日本語) */
export function buildDraftPrText(draft: FilteredDraft, context: DraftContext): { title: string; body: string } {
  const lines: string[] = [
    `記事「${context.articleTitle}」(${context.eventType}/${context.postId}) に、作品と会場の一覧に無い物が出たため、AI ライターが下書きを作りました。`,
    '中身を確かめ、直してからマージしてください。マージすると、取り込みがこの記事の作品・会場を一覧から引けるようになります。',
    '',
  ];
  if (draft.works.length > 0) {
    lines.push('## 作品 (`title-romaji-mapping.yaml`)', '', '| 作品名 | slug | 記事の slug (別名) | 親の候補 |', '|---|---|---|---|');
    for (const work of draft.works) {
      lines.push(
        `| ${work.name} | \`${work.slug}\` | ${work.articleSlug !== null && work.articleSlug !== work.slug ? `\`${work.articleSlug}\`` : '—'} | ${work.parentCandidate ?? '—'} |`,
      );
    }
    lines.push(
      '',
      '- media は書いていません (記事から貯まります。固定したい時だけ足してください)',
      '- 親の候補がある作品は、シリーズなら親の作品の別名にまとめてください (親は手書きの辞書に media 付きで置きます)',
      '',
    );
  }
  if (draft.venues.length > 0) {
    lines.push('## 会場 (`venue-master.yaml`)', '', '| 名前 | slug | 都道府県 | ブランド | 記事の表記 |', '|---|---|---|---|---|');
    for (const venue of draft.venues) {
      const brand =
        venue.brand.kind === 'none'
          ? 'ブランドを決められなかった'
          : `${venue.brand.name} (\`${venue.brand.slug}\`${venue.brand.kind === 'new' ? '、brand-slugs に追加' : ''})`;
      lines.push(`| ${venue.name} | \`${venue.slug}\` | ${venue.prefecture ?? '未記入'} | ${brand} | ${venue.label} |`);
    }
    lines.push('');
    if (draft.venues.some((venue) => venue.prefecture === null)) {
      lines.push(
        '- ⚠️ 都道府県が未記入の会場があります (記事の会場が複数の都道府県にまたがり、どれがどこか決められないため)。足すまで CI (`validate-templates`) が通りません',
      );
    }
    lines.push('- 市区町村は未記入です。公式の店舗情報で足してください');
    if (draft.venues.some((venue) => venue.brand.kind === 'new')) {
      lines.push(
        '- brand-slugs に足したブランドが自社で運営する公式サイトがあれば、`brand_hosts` にもホスト名を足してください (会場名にブランド名を補うのに使う)',
      );
    }
    lines.push('');
  }
  if (draft.unpairedSlugs.length > 0) {
    lines.push(
      '## 作品に結べなかった記事の slug',
      '',
      `辞書に無い作品が複数あり、記事の slug (${draft.unpairedSlugs.map((slug) => `\`${slug}\``).join('、')}) がどの作品の物か決められませんでした。該当する作品の別名に足してください。`,
      '',
    );
  }
  if (draft.renamedSlugs.length > 0) {
    lines.push(
      '## 既存と重なった slug',
      '',
      ...draft.renamedSlugs.map(({ from, to }) => `- \`${from}\` が既にあるため \`${to}\` にしました`),
      '',
    );
  }
  return { title: `🌱 下書き: 一覧に無い作品・会場 (${context.eventType}/${context.postId})`, body: lines.join('\n') };
}
