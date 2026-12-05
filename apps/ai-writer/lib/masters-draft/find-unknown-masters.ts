/**
 * 記事に出た、作品と会場の一覧に無い作品・会場を見つける (Layer 1、純粋関数。2026-12-06)。
 *
 * 見つけた物は、templates への下書きの PR (作品と会場の一覧に足す案) にする。下書きの PR を BOSS が
 * マージすると、取り込みが記事の作品・会場を一覧から引けるようになり、人手のキューに残らない。
 *
 * - 作品: 辞書に無い作品の名前 (`alignEventDataSlugs` の `unknownWorks`)。記事の `title_slugs` のうち
 *   辞書で引けない slug が 1 つで、辞書に無い作品も 1 つなら、その slug を作品の記事の slug とする
 *   (下書きの別名に入れ、取り込みが記事と作品を結ぶ)。2 つ以上ある時は対応を決められないので、
 *   slug を付けない (推測で結ばない)
 * - 会場: 取り込みと同じ照合 (`venue_label` を正規化し、一覧の名前と別名の正規化形に当てる) で
 *   当たらない会場。取り込みが会場として扱わない label (空・企画名と同じ・「、」で連結) は見ない
 * - ブランド: `venue_label` の先頭が brand-slugs に当たればそのブランド。当たらなければ最後の空白で
 *   分け、前をブランド名・後ろを立地とする (会場の名前の規約は「ブランド名と店舗名の間は半角スペース 1 つ」)。
 *   空白が無ければブランドを決めない
 * - 都道府県: 記事の都道府県が 1 つに決まる時だけ、すべての会場に付ける (templates の検証が必須にしている)。
 *   複数の時は付けない (どの会場がどこかは推測しない)
 */
import { normalizeAlias } from '@revolution/schemas/normalize-alias';

import { matchBrand } from '../utils/store-derivation';

export interface UnknownWork {
  /** 作品名 (抽出の値) */
  name: string;
  /** 記事の title_slugs の slug (決まらなければ null) */
  articleSlug: string | null;
}

export type DraftBrand =
  /** brand-slugs にあるブランド */
  | { kind: 'known'; name: string; slug: string }
  /** brand-slugs に無いブランド (最後の空白で分けた前の部分) */
  | { kind: 'new'; name: string }
  /** 名前に空白が無く、ブランドを決められなかった */
  | { kind: 'none' };

export interface UnknownVenue {
  /** 記事の venue_label */
  label: string;
  /** 下書きの名前 (NFKC で半角にし、空白を 1 つにまとめた物) */
  name: string;
  brand: DraftBrand;
  /** 立地 (ブランドの後ろ)。ブランドを決められなかった時は null */
  location: string | null;
  /** 都道府県 (記事の都道府県が 1 つに決まる時だけ。会場ごとの対応は推測しない) */
  prefecture: string | null;
}

export interface UnknownMasters {
  works: UnknownWork[];
  venues: UnknownVenue[];
  /** 辞書で引けない記事の slug のうち、作品に結べなかった物 (PR の本文で知らせる) */
  unpairedSlugs: string[];
}

export interface FindUnknownMastersInput {
  unknownWorks: readonly string[];
  titleSlugs: readonly string[];
  /** slug が辞書の slug か、辞書の slug の形の別名なら true */
  isKnownTitleSlug: (slug: string) => boolean;
  occurrences: ReadonlyArray<{ venue_label: string | null }>;
  eventName: string | null | undefined;
  /** 会場の一覧の名前と別名の正規化形 */
  knownVenueAliases: ReadonlySet<string>;
  /** brand-slugs.yaml の brand_slugs (ブランド名 → slug) */
  brandSlugs: Readonly<Record<string, string>>;
  /** 記事の都道府県が 1 つに決まる時の正式名 (jp-prefecture.yaml のキー)。複数・不明なら null */
  prefecture: string | null;
}

/**
 * 記事の都道府県の slug が 1 つに決まる時、その正式名を返す (jp-prefecture.yaml でその slug に当たる最初のキー。
 * 略称のキーより先に正式名が書かれている)。0 個・複数なら null
 */
export function singlePrefectureName(
  prefectureSlugs: readonly string[],
  prefectures: Readonly<Record<string, string>>,
): string | null {
  const slugs = [...new Set(prefectureSlugs)];
  if (slugs.length !== 1) return null;
  return Object.entries(prefectures).find(([, slug]) => slug === slugs[0])?.[0] ?? null;
}

/** 会場の名前の規約に寄せる: NFKC で全角英数と全角空白を半角にし、空白の並びを 1 つにする */
export function toDraftVenueName(label: string): string {
  return label.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

function draftBrandOf(name: string, brandSlugs: Readonly<Record<string, string>>): Pick<UnknownVenue, 'brand' | 'location'> {
  const known = matchBrand(name, Object.keys(brandSlugs));
  if (known !== null) {
    const location = name.slice(known.length).trim();
    return { brand: { kind: 'known', name: known, slug: brandSlugs[known]! }, location: location === '' ? null : location };
  }
  const lastSpace = name.lastIndexOf(' ');
  if (lastSpace <= 0) return { brand: { kind: 'none' }, location: null };
  return { brand: { kind: 'new', name: name.slice(0, lastSpace) }, location: name.slice(lastSpace + 1) };
}

export function findUnknownMasters(input: FindUnknownMastersInput): UnknownMasters {
  const unresolvedSlugs = [...new Set(input.titleSlugs.filter((slug) => !input.isKnownTitleSlug(slug)))];
  const unknownWorks = [...new Set(input.unknownWorks)];
  const pairable = unknownWorks.length === 1 && unresolvedSlugs.length === 1;
  const works = unknownWorks.map((name) => ({
    name,
    articleSlug: pairable ? unresolvedSlugs[0]! : null,
  }));

  const venues: UnknownVenue[] = [];
  const seen = new Set<string>();
  for (const { venue_label: label } of input.occurrences) {
    // 取り込みが会場として扱わない label (plan-ingest.ts の G2) は見ない
    if (label === null || label.trim() === '' || label === input.eventName || label.includes('、')) continue;
    const key = normalizeAlias(label);
    if (key === '' || input.knownVenueAliases.has(key) || seen.has(key)) continue;
    seen.add(key);
    const name = toDraftVenueName(label);
    venues.push({ label, name, ...draftBrandOf(name, input.brandSlugs), prefecture: input.prefecture });
  }

  return { works, venues, unpairedSlugs: pairable ? [] : unresolvedSlugs };
}
