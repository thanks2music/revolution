import type { OccurrenceStatus } from '@revolution/schemas/occurrence';

import { fromAreaSlug, PREFECTURES, prefectureOfRegion, toAreaSlug } from '@/lib/area/prefectures';
import type { PrimaryCategory } from '@/lib/event/contracts';
import { OCCURRENCE_STATUS_LABELS, OCCURRENCE_STATUS_ORDER } from '@/lib/occurrence/status';

import { normalizeForSearch, toSearchTerms } from './normalize';
import { FACET_KEYS, type FacetKey, type SearchSort, type SearchState } from './params';

/**
 * サイト全体の検索 (`/search`、one-more-time #427) の本体 (Layer 1、純粋関数)。
 * 公開済みの開催を全件メモリに持ち、語・絞り込み・並び替えをここで当てる (DB 側の検索は使わない。
 * 開催が数千件になったら DB の検索へ移す。#427 の仕様 Q3)。
 *
 * - 開催: すべての語が、どれかの欄 (作品名・作品の別名・企画名・会場名・会場の別名・地域・種別名) に当たる物 (AND)
 * - 上の節 (作品・企画・会場): 語の**どれか**が名前 (作品と会場は別名も) に当たる物。絞り込みは掛けない
 * - 絞り込み: 同じ軸の中は OR、軸どうしは AND。選択肢の件数は、語と**他の軸**で絞った後の数
 */

export type SearchTitle = { slug: string; name: string };

/** 検索の対象の開催 1 件 (問い合わせの結果を、照合と表示に要る形にした物) */
export type SearchOccurrence = {
  id: number;
  eventId: number;
  slug: string;
  status: OccurrenceStatus;
  startsOn: string | null;
  endsOn: string | null;
  ratingSum: number;
  ratingCount: number;
  eventName: string;
  primaryCategory: PrimaryCategory;
  /** 名前順 */
  titles: SearchTitle[];
  /** 会場マスタの slug。会場マスタの無い開催は null */
  venueSlug: string | null;
  /** 会場名 (会場マスタが無ければ開催の会場の表記)。どちらも無ければ null */
  venueName: string | null;
  prefecture: string | null;
  city: string | null;
};

export type SearchIndex = {
  occurrences: SearchOccurrence[];
  /** 作品の slug → 別名 (anon には非公開。照合にだけ使い、画面に出さない) */
  titleAliases: Record<string, string[]>;
  /** 会場の slug → 別名 (同上) */
  venueAliases: Record<string, string[]>;
  /** 作品と種別の slug → 名前。語で当たった開催に無い値を選んでいる時も、チップに名前を出すため (`facetNames`) */
  names: FacetNames;
};

export type FacetNames = { title: Record<string, string>; type: Record<string, string> };

/** 全件から、作品と種別の slug → 名前の表を作る。索引を作る時に 1 度だけ呼ぶ */
export function facetNames(occurrences: SearchOccurrence[]): FacetNames {
  const names: FacetNames = { title: {}, type: {} };
  for (const occurrence of occurrences) {
    names.type[occurrence.primaryCategory.slug] = occurrence.primaryCategory.name;
    for (const title of occurrence.titles) names.title[title.slug] = title.name;
  }
  return names;
}

export type TitleHit = SearchTitle & { occurrenceCount: number; reviewCount: number };
export type EventHit = {
  id: number;
  name: string;
  primaryCategory: PrimaryCategory;
  venueCount: number;
};
export type VenueHit = { slug: string; name: string; region: string; occurrenceCount: number };

export type FacetOption = { value: string; label: string; count: number; selected: boolean };
export type ActiveFilter = { key: FacetKey; value: string; label: string };

export type SearchResult = {
  terms: string[];
  /** 語が 1 つの作品の名前か別名にちょうど一致した時の、その作品 (大きいカードで出す) */
  exactTitle: TitleHit | null;
  /** 上の節の作品 (exactTitle を除く) */
  titles: TitleHit[];
  events: EventHit[];
  venues: VenueHit[];
  /** 上の節の各節の、上限 (SECTION_LIMIT) で切る前の件数。見出しの件数に使う */
  sectionTotals: { titles: number; events: number; venues: number };
  /** 語だけで当たった開催 (絞り込みの前) の id。今の並び替えの順 */
  matchedIds: number[];
  /** 語と絞り込みで当たった開催。並び替え済み */
  occurrences: SearchOccurrence[];
  facets: Record<FacetKey, FacetOption[]>;
  activeFilters: ActiveFilter[];
};

/** 上の節の各節に出す件数の上限 */
const SECTION_LIMIT = 10;
/** 開催の 1 ページの件数 */
export const SEARCH_PAGE_SIZE = 20;

/** 照合の対象を 1 つの文字列にする。欄の間に語に含まれない文字を挟み、欄をまたいで当たらないようにする */
const FIELD_SEPARATOR = '\u0001';

function haystack(fields: (string | null | undefined)[]): string {
  return fields
    .filter((field): field is string => Boolean(field))
    .map(normalizeForSearch)
    .join(FIELD_SEPARATOR);
}

function occurrenceHaystack(occurrence: SearchOccurrence, index: SearchIndex): string {
  return haystack([
    ...occurrence.titles.flatMap(title => [title.name, ...(index.titleAliases[title.slug] ?? [])]),
    occurrence.eventName,
    occurrence.venueName,
    ...(occurrence.venueSlug ? (index.venueAliases[occurrence.venueSlug] ?? []) : []),
    occurrence.prefecture,
    occurrence.city,
    occurrence.primaryCategory.name,
  ]);
}

/** 開催の都道府県 (正式な名前)。会場の都道府県の書き方のゆれ (「東京」) も寄せる。分からなければ null */
function prefectureOf(occurrence: SearchOccurrence): string | null {
  return occurrence.prefecture ? prefectureOfRegion(occurrence.prefecture) : null;
}

/** 開催の、その軸の値と表示名 (作品は複数ありうる。都道府県が分からなければ無し) */
function facetValues(occurrence: SearchOccurrence, key: FacetKey): { value: string; label: string }[] {
  switch (key) {
    case 'status':
      return [{ value: occurrence.status, label: OCCURRENCE_STATUS_LABELS[occurrence.status] }];
    case 'type':
      return [{ value: occurrence.primaryCategory.slug, label: occurrence.primaryCategory.name }];
    case 'title':
      return occurrence.titles.map(title => ({ value: title.slug, label: title.name }));
    case 'pref': {
      const prefecture = prefectureOf(occurrence);
      const slug = prefecture ? toAreaSlug(prefecture) : null;
      return prefecture && slug ? [{ value: slug, label: prefecture }] : [];
    }
  }
}

/** 開催が、その軸の選んだ値のどれかに当たるか (選んでいなければ当たる) */
function matchesFacet(occurrence: SearchOccurrence, key: FacetKey, selected: string[]): boolean {
  return selected.length === 0 || facetValues(occurrence, key).some(({ value }) => selected.includes(value));
}

function matchesFacetsExcept(occurrence: SearchOccurrence, state: SearchState, except?: FacetKey) {
  return FACET_KEYS.every(key => key === except || matchesFacet(occurrence, key, state[key]));
}

const statusRank = (status: OccurrenceStatus) => OCCURRENCE_STATUS_ORDER.indexOf(status);

/** 日付の比較 (null は後ろ)。desc で新しい順 */
function compareDate(a: string | null, b: string | null, desc = false): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  // YYYY-MM-DD なので文字の大小がそのまま日付の前後
  const order = a < b ? -1 : 1;
  return desc ? -order : order;
}

/**
 * 終了間近順。状態の表示順 (開催中 → 開催予定 → 日程未発表 → 終了 → 中止)。
 * 開催中と開催予定は終了日の近い順、終了と中止は終了日の新しい順。同じなら id 順
 */
function compareEnding(a: SearchOccurrence, b: SearchOccurrence): number {
  const rank = statusRank(a.status) - statusRank(b.status);
  if (rank !== 0) return rank;
  const desc = a.status === 'ended' || a.status === 'cancelled';
  return compareDate(a.endsOn, b.endsOn, desc) || a.id - b.id;
}

const average = (occurrence: SearchOccurrence) => occurrence.ratingSum / occurrence.ratingCount;

const COMPARATORS: Record<SearchSort, (a: SearchOccurrence, b: SearchOccurrence) => number> = {
  ending: compareEnding,
  // 口コミの無い開催は最後に置き、その中は終了間近順
  rating: (a, b) => {
    if (a.ratingCount > 0 && b.ratingCount > 0) {
      return average(b) - average(a) || b.ratingCount - a.ratingCount || compareEnding(a, b);
    }
    return Number(b.ratingCount > 0) - Number(a.ratingCount > 0) || compareEnding(a, b);
  },
  reviews: (a, b) => b.ratingCount - a.ratingCount || compareEnding(a, b),
};

/** 名前か別名に、語のどれかが含まれるか。ちょうど一致したかも返す */
function nameMatch(names: string[], terms: string[]): { hit: boolean; exact: boolean } {
  const normalized = names.map(normalizeForSearch);
  return {
    hit: terms.some(term => normalized.some(name => name.includes(term))),
    exact: terms.some(term => normalized.includes(term)),
  };
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'ja');

function findTitles(index: SearchIndex, terms: string[]) {
  const titles = new Map<string, TitleHit>();
  for (const occurrence of index.occurrences) {
    for (const title of occurrence.titles) {
      const current = titles.get(title.slug);
      if (current) {
        current.occurrenceCount += 1;
        current.reviewCount += occurrence.ratingCount;
      } else {
        titles.set(title.slug, { ...title, occurrenceCount: 1, reviewCount: occurrence.ratingCount });
      }
    }
  }
  const hits = [...titles.values()].flatMap(title => {
    const match = nameMatch([title.name, ...(index.titleAliases[title.slug] ?? [])], terms);
    return match.hit ? [{ title, exact: match.exact }] : [];
  });
  const exact = hits.filter(hit => hit.exact);
  // ちょうど一致した作品が 1 つの時だけ大きいカードにする (2 つ以上なら、どれも小さいカード)
  const exactTitle = exact.length === 1 ? exact[0].title : null;
  const others = hits
    .map(hit => hit.title)
    .filter(title => title.slug !== exactTitle?.slug)
    .sort((a, b) => b.occurrenceCount - a.occurrenceCount || byName(a, b));
  return { exactTitle, titles: others.slice(0, SECTION_LIMIT), total: others.length };
}

function findEvents(index: SearchIndex, terms: string[]): { events: EventHit[]; total: number } {
  const events = new Map<number, EventHit & { venues: Set<string>; count: number }>();
  for (const occurrence of index.occurrences) {
    const venueKey = occurrence.venueSlug ?? occurrence.venueName ?? `occurrence-${occurrence.id}`;
    const current = events.get(occurrence.eventId);
    if (current) {
      current.venues.add(venueKey);
      current.count += 1;
      continue;
    }
    events.set(occurrence.eventId, {
      id: occurrence.eventId,
      name: occurrence.eventName,
      primaryCategory: occurrence.primaryCategory,
      venueCount: 0,
      venues: new Set([venueKey]),
      count: 1,
    });
  }
  const hits = [...events.values()]
    .filter(event => nameMatch([event.name], terms).hit)
    .sort((a, b) => b.count - a.count || byName(a, b));
  return {
    events: hits
      .slice(0, SECTION_LIMIT)
      .map(({ venues, count: _count, ...event }) => ({ ...event, venueCount: venues.size })),
    total: hits.length,
  };
}

function findVenues(index: SearchIndex, terms: string[]): { venues: VenueHit[]; total: number } {
  const venues = new Map<string, VenueHit>();
  for (const occurrence of index.occurrences) {
    if (!occurrence.venueSlug || !occurrence.venueName) continue;
    const current = venues.get(occurrence.venueSlug);
    if (current) {
      current.occurrenceCount += 1;
      continue;
    }
    venues.set(occurrence.venueSlug, {
      slug: occurrence.venueSlug,
      name: occurrence.venueName,
      region: [occurrence.prefecture, occurrence.city].filter(Boolean).join(' '),
      occurrenceCount: 1,
    });
  }
  const hits = [...venues.values()]
    .filter(venue => nameMatch([venue.name, ...(index.venueAliases[venue.slug] ?? [])], terms).hit)
    .sort((a, b) => b.occurrenceCount - a.occurrenceCount || byName(a, b));
  return { venues: hits.slice(0, SECTION_LIMIT), total: hits.length };
}

/** 都道府県の並び (JIS の順)。件数が同じ時の並びに使う */
const PREFECTURE_ORDER = new Map<string, number>(PREFECTURES.map(([, slug], i) => [slug, i]));

function buildFacets(
  matched: SearchOccurrence[],
  state: SearchState,
  labelOf: (key: FacetKey, value: string) => string
): Record<FacetKey, FacetOption[]> {
  const facets = {} as Record<FacetKey, FacetOption[]>;
  for (const key of FACET_KEYS) {
    const counts = new Map<string, { label: string; count: number }>();
    const add = (value: string, label: string) => {
      const current = counts.get(value);
      if (current) current.count += 1;
      else counts.set(value, { label, count: 1 });
    };
    for (const occurrence of matched) {
      if (!matchesFacetsExcept(occurrence, state, key)) continue;
      for (const { value, label } of facetValues(occurrence, key)) add(value, label);
    }
    // 選んでいる値は、件数が 0 でも残す (外せるように)
    for (const value of state[key]) {
      if (!counts.has(value)) counts.set(value, { label: labelOf(key, value), count: 0 });
    }
    facets[key] = [...counts.entries()]
      .map(([value, { label, count }]) => ({
        value,
        label,
        count,
        selected: (state[key] as readonly string[]).includes(value),
      }))
      .sort(facetOrder(key));
  }
  return facets;
}

function facetOrder(key: FacetKey) {
  if (key === 'status') {
    return (a: FacetOption, b: FacetOption) =>
      statusRank(a.value as OccurrenceStatus) - statusRank(b.value as OccurrenceStatus);
  }
  return (a: FacetOption, b: FacetOption) =>
    b.count - a.count ||
    (key === 'pref'
      ? (PREFECTURE_ORDER.get(a.value) ?? 0) - (PREFECTURE_ORDER.get(b.value) ?? 0)
      : a.label.localeCompare(b.label, 'ja'));
}

/**
 * 選んだ値の表示名。語で当たった開催に無い値 (語を変えた後に残った作品など) も、索引の名前の表から引く。
 * 表にも無ければ (データから消えた値など)、URL の値をそのまま出す
 */
function labelOf(names: FacetNames, key: FacetKey, value: string): string {
  if (key === 'status') return OCCURRENCE_STATUS_LABELS[value as OccurrenceStatus] ?? value;
  if (key === 'pref') return fromAreaSlug(value) ?? value;
  return names[key][value] ?? value;
}

export function searchSite(index: SearchIndex, state: SearchState): SearchResult {
  const terms = toSearchTerms(state.q);
  const matched =
    terms.length === 0
      ? index.occurrences
      : index.occurrences.filter(occurrence => {
          const text = occurrenceHaystack(occurrence, index);
          return terms.every(term => text.includes(term));
        });
  const sorted = [...matched].sort(COMPARATORS[state.sort]);
  const occurrences = sorted.filter(occurrence => matchesFacetsExcept(occurrence, state));
  const facets = buildFacets(matched, state, (key, value) => labelOf(index.names, key, value));
  const activeFilters = FACET_KEYS.flatMap(key =>
    state[key].map(value => ({
      key,
      value,
      label: facets[key].find(option => option.value === value)?.label ?? labelOf(index.names, key, value),
    }))
  );
  const titleHits = terms.length > 0 ? findTitles(index, terms) : { exactTitle: null, titles: [], total: 0 };
  const eventHits = terms.length > 0 ? findEvents(index, terms) : { events: [], total: 0 };
  const venueHits = terms.length > 0 ? findVenues(index, terms) : { venues: [], total: 0 };

  return {
    terms,
    exactTitle: titleHits.exactTitle,
    titles: titleHits.titles,
    events: eventHits.events,
    venues: venueHits.venues,
    sectionTotals: { titles: titleHits.total, events: eventHits.total, venues: venueHits.total },
    matchedIds: sorted.map(occurrence => occurrence.id),
    occurrences,
    facets,
    activeFilters,
  };
}

/** そのページの開催と、ページの数。ページが範囲の外なら null (呼び出し側で 404) */
export function pageOf(occurrences: SearchOccurrence[], page: number) {
  const totalPages = Math.max(1, Math.ceil(occurrences.length / SEARCH_PAGE_SIZE));
  if (page > totalPages) return null;
  const start = (page - 1) * SEARCH_PAGE_SIZE;
  return { items: occurrences.slice(start, start + SEARCH_PAGE_SIZE), totalPages };
}
