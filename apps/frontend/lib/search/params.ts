import type { OccurrenceStatus } from '@revolution/schemas/occurrence';

import { fromAreaSlug } from '@/lib/area/prefectures';
import { OCCURRENCE_STATUS_ORDER } from '@/lib/occurrence/status';
import { parsePageParam } from '@/lib/reviews/paths';

import { SEARCH_PATH } from './constants';
import { cleanQuery } from './normalize';

/**
 * `/search` の URL の形 (Layer 1、純粋関数)。
 * `/search?q=…&status=…&pref=…&type=…&title=…&sort=…&page=…`。絞り込みは同じキーを繰り返して複数を選ぶ
 * (`?status=ongoing&status=ended`)。値は URL の識別子 (状態の値・都道府県のローマ字・種別と作品の slug)。
 */

export { SEARCH_PATH } from './constants';

export const SEARCH_SORTS = ['ending', 'rating', 'reviews'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

export const SORT_LABELS: Record<SearchSort, string> = {
  ending: '終了間近順',
  rating: '評価が高い順',
  reviews: '口コミが多い順',
};

/** 絞り込みの軸。並びは画面の並び (状態 → エリア → 種別 → 作品) */
export const FACET_KEYS = ['status', 'pref', 'type', 'title'] as const;
export type FacetKey = (typeof FACET_KEYS)[number];

export type SearchState = {
  /** 入力の語 (整える前。入力欄に戻す) */
  q: string;
  status: OccurrenceStatus[];
  /** 都道府県のローマ字 (`tokyo`) */
  pref: string[];
  /** 種別の slug */
  type: string[];
  /** 作品の slug */
  title: string[];
  sort: SearchSort;
  page: number;
};

type RawParams = { [key: string]: string | string[] | undefined } | undefined;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** 1 つの軸で選べる値の数の上限 (URL を長くしすぎない) */
const MAX_VALUES_PER_FACET = 50;

function values(raw: string | string[] | undefined): string[] {
  if (raw === undefined) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function unique(list: string[]): string[] {
  return [...new Set(list)].slice(0, MAX_VALUES_PER_FACET);
}

/**
 * URL の検索パラメータを読む。知らない値 (状態の値でない・都道府県でない・slug の形でない) は落とす。
 * `?page=` が正の整数でない時は null (呼び出し側で 404 にする。`/reviews` と同じ)
 */
export function parseSearchParams(raw: RawParams): SearchState | null {
  const params = raw ?? {};
  const page = parsePageParam(params.page);
  if (page === null) return null;
  const first = (key: string) => values(params[key])[0];
  const statusSet = new Set(values(params.status));
  const sort = first('sort');
  return {
    q: cleanQuery(first('q')),
    // 状態は表示の順に揃える (URL の並びが違っても同じ状態になるように)
    status: OCCURRENCE_STATUS_ORDER.filter(status => statusSet.has(status)),
    pref: unique(values(params.pref).filter(slug => fromAreaSlug(slug) !== null)),
    type: unique(values(params.type).filter(slug => SLUG.test(slug))),
    title: unique(values(params.title).filter(slug => SLUG.test(slug))),
    sort: SEARCH_SORTS.includes(sort as SearchSort) ? (sort as SearchSort) : 'ending',
    page,
  };
}

/** 絞り込みを 1 つでも掛けているか */
export function hasFacetFilters(state: SearchState): boolean {
  return FACET_KEYS.some(key => state[key].length > 0);
}

/**
 * 今の状態に変更を当てた URL。語・絞り込み・並び替えを変えたら 1 ページ目に戻す
 * (page を明示した時だけそのページ)。既定の値 (並び替えの既定・1 ページ目・空の語) は URL に書かない
 */
export function searchHref(state: SearchState, patch: Partial<SearchState> = {}): string {
  const next: SearchState = { ...state, page: 1, ...patch };
  const params = new URLSearchParams();
  if (next.q) params.set('q', next.q);
  for (const key of FACET_KEYS) for (const value of next[key]) params.append(key, value);
  if (next.sort !== 'ending') params.set('sort', next.sort);
  if (next.page > 1) params.set('page', String(next.page));
  const query = params.toString();
  return query ? `${SEARCH_PATH}?${query}` : SEARCH_PATH;
}

/** 選んでいれば外し、選んでいなければ足す */
export function toggled<T extends string>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter(item => item !== value) : [...list, value];
}
