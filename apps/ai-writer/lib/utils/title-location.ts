/**
 * 記事タイトルの「場所」の部分を、会場の決定表 (`deriveStoreContext`) の結果から決める (one-more-time #418)。
 *
 * - 会場が 1 つ: `{種別} in {会場名}` (例: `カフェ in カフェA渋谷店`)
 * - 会場が複数で、ブランドが 1 つ: `× {ブランド}` (例: `× カフェA`)
 * - それ以外 (ブランドが複数・決まらない): `{種別} in {都市}` (例: `カフェ in 東京/大阪`)
 *
 * 2026-12-04 BOSS 決定。以前は店舗名と都市を別々に LLM に渡し、どちらを使うかを LLM が選んでいたため、
 * 会場が 1 つでも `in 東京` になることがあった (revolution#508)。
 *
 * 会場が 1 つの形では、ブランド名と店舗名の間の空白だけを詰める (`カフェA 渋谷店` → `カフェA渋谷店`)。タイトルは空白で語を
 * 区切るため、`カフェ in カフェA 渋谷店 11月28日より開催` では区切りが読めない。ただしブランド名が英字で終わる時は空白を残す
 * (`BRAND CAFE 渋谷` を `BRAND CAFE渋谷` にしない)。ブランド名の中の空白 (`BRAND CAFE`) は詰めない。
 *
 * 純粋関数。
 *
 * @module lib/utils/title-location
 */

import { CITY_JOIN_TITLE, formatRoundedCityLabel, parseRoundedCityLabel, type StoreContext } from './store-derivation';

export interface TitleLocation {
  /** 作品名の後ろに置く場所の部分 */
  primary: string;
  /** primary では文字数の上限に収まらない時に使う、都市の形。primary が都市の形なら null */
  fallback: string | null;
  /**
   * プロンプトには載せないが、タイトルに含まれていてよい形。都市を数で丸めた形 (`カフェ in 3都市`)。
   * 開催地をそろえる処理 (`enforceTitleCityLabel`) が、上限に収まらない時にこの形に置き換えるため
   */
  accepted?: string[];
}

type TitleLocationInput = Pick<StoreContext, '会場数' | 'ブランド一覧' | '見出し形式' | '代表店舗名' | '都市表記タイトル用'>;

/** ブランド名の末尾が英数字か (その後ろの空白を詰めると語がくっついて読めない) */
const ENDS_WITH_LATIN = /[A-Za-z0-9&.!'’]$/;

/**
 * 会場名のブランド名と店舗名の間の空白を詰める。ブランド名で始まらない、またはブランド名が英字で終わるなら、そのまま
 */
function joinBrandAndStore(venue: string, brands: readonly string[]): string {
  const brand = brands.find((name) => venue.startsWith(name));
  if (!brand || ENDS_WITH_LATIN.test(brand)) return venue;
  return `${brand}${venue.slice(brand.length).trimStart()}`;
}

/**
 * タイトルの場所を決める。種別の表記か、場所を表す値が無ければ null (呼び出し側は従来どおり LLM に任せる)。
 */
export function deriveTitleLocation(store: TitleLocationInput, eventTypeLabel: string | null | undefined): TitleLocation | null {
  const kind = (eventTypeLabel ?? '').trim();
  if (kind.length === 0) return null;
  const cities = store.都市表記タイトル用.trim();
  const cityForm = cities.length > 0 ? `${kind} in ${cities}` : null;
  // 都市を数で丸めた形 (3 都市を並べると上限を超える時に、開催地をそろえる処理が使う)
  const cityCount = parseRoundedCityLabel(cities) ?? cities.split(CITY_JOIN_TITLE).length;
  const rounded = cityForm && cityCount >= 2 && parseRoundedCityLabel(cities) === null ? [`${kind} in ${formatRoundedCityLabel(cityCount)}`] : [];
  const venue = store.代表店舗名.trim();

  if (store.見出し形式 === 'venue' && venue.length > 0) {
    // 会場が 1 つで都市が無い時は決めない (長い会場名で上限に収まらない時の逃げ道が無く、作り直しても通らないため。LLM に任せる)
    if (store.会場数 === 1) {
      return cityForm ? { primary: `${kind} in ${joinBrandAndStore(venue, store.ブランド一覧)}`, fallback: cityForm, accepted: rounded } : null;
    }
    if (store.ブランド一覧.length === 1) return { primary: `× ${venue}`, fallback: cityForm, accepted: rounded };
  }
  return cityForm ? { primary: cityForm, fallback: null, accepted: rounded } : null;
}

/** タイトルが、決めた場所 (primary か fallback) をそのまま含むか */
export function titleHasLocation(title: string, location: TitleLocation): boolean {
  return [location.primary, location.fallback, ...(location.accepted ?? [])].some((form) => form !== null && title.includes(form));
}
