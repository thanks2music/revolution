/**
 * 公式サイトのホスト名から、そのサイトを運営するブランドを決め、会場名にブランド名を補う。
 *
 * @description
 * 会場名 (`occurrences[].venue_label`) は「ブランド名 + 半角スペース + 店舗名」に揃える
 * (one-more-time #445)。抽出の LLM はブランド名を付けたり付けなかったりする
 * (同じページで「プリンセスカフェ 日比谷OKUROJI」と「日比谷OKUROJI H05区画」が出た)。
 * ブランド名が無いと `store-derivation.ts` の決定表が別の段に落ち、見出し・リード文・
 * お問い合わせの書き方が実行ごとに変わる。
 *
 * ブランドが自社で運営するサイト (Templates の `brand-slugs.yaml` の `brand_hosts`) に載る会場は、
 * そのブランドの店舗である。そこで、どのブランド名でも始まらない会場名にだけ、サイトのブランド名を足す。
 * サイトのブランド名の後ろに空白が無ければ入れる。別のブランド名で始まる会場名 (他社の会場) には触れない。
 *
 * 純粋関数。辞書の読み込みは呼び出し側が行う。
 *
 * @module lib/utils/site-brand
 */

import type { EventDataOccurrence } from '@revolution/schemas/mdx-frontmatter';

import { matchBrand } from './store-derivation';

/**
 * 公式サイトの URL から、そのサイトを運営するブランドを返す。辞書に無いホストなら null。
 * ホスト名は小文字にして完全一致で比べる (部分一致にすると、別のサイトのホスト名の一部と偶然一致しうる)。
 */
export function resolveSiteBrand(
  officialUrl: string | null | undefined,
  brandHosts: Record<string, string> | null | undefined,
): string | null {
  if (!officialUrl || !brandHosts) return null;
  let host: string;
  try {
    host = new URL(officialUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [key, brand] of Object.entries(brandHosts)) {
    if (key.toLowerCase() === host) return brand;
  }
  return null;
}

export interface PrefixSiteBrandResult {
  occurrences: EventDataOccurrence[];
  /** 補った会場名 (ログ用。`前 → 後`) */
  changes: string[];
}

/**
 * 会場名を「サイトのブランド名 + 半角スペース + 店舗名」に揃えた名前を返す。揃える必要が無い時は null。`siteBrand` が null なら null。
 * - どのブランド名でも始まらなければ、サイトのブランド名を足す (「日比谷OKUROJI」→「プリンセスカフェ 日比谷OKUROJI」)
 * - サイトのブランド名のすぐ後ろに空白が無ければ、空白を入れる (「プリンセスカフェ枚方モール店」→「プリンセスカフェ 枚方モール店」)。
 *   LLM は同じページでも空白を付けたり付けなかったりするため。サイトのブランドに限る (辞書の短いブランド名が別の語の一部になっている
 *   会場名 (「イオン」と「イオンモール…」) を割らないため)
 */
export function prefixSiteBrandToLabel(
  label: string | null | undefined,
  siteBrand: string | null,
  brandNames: readonly string[],
): string | null {
  const trimmed = label?.trim();
  if (!siteBrand || !trimmed) return null;
  const names = brandNames.includes(siteBrand) ? brandNames : [...brandNames, siteBrand];
  const brand = matchBrand(trimmed, names);
  if (brand === null) return `${siteBrand} ${trimmed}`;
  const rest = trimmed.slice(siteBrand.length);
  if (brand === siteBrand && rest.length > 0 && !/^\s/.test(rest)) return `${siteBrand} ${rest}`;
  return null;
}

/**
 * どのブランド名でも始まらない会場名に、サイトのブランド名を足す。入力は変更しない。
 * `siteBrand` が null なら何もしない。
 */
export function prefixSiteBrand(
  occurrences: readonly EventDataOccurrence[],
  siteBrand: string | null,
  brandNames: readonly string[],
): PrefixSiteBrandResult {
  const changes: string[] = [];
  const result = occurrences.map((occ) => {
    const prefixed = prefixSiteBrandToLabel(occ.venue_label, siteBrand, brandNames);
    if (prefixed === null) return occ;
    changes.push(`${occ.venue_label?.trim()} → ${prefixed}`);
    return { ...occ, venue_label: prefixed };
  });
  return { occurrences: result, changes };
}
