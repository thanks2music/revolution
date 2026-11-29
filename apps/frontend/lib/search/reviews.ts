import type { SearchResult } from './search';

/**
 * 検索の結果に出す口コミを、どの開催から引くか (Layer 1、純粋関数。one-more-time #427 の Q18・Q19)。
 *
 * - results: 当たった開催の口コミ。語も絞り込みも無い時は全部の開催 (ids は渡さない)
 * - unfiltered: 絞り込みのせいで開催が 0 件の時。絞り込みを外した時 (語だけ) の開催の口コミ
 * - latest: 語が何にも当たらない時。サイト全体の新着の口コミ
 */
export type ReviewScope =
  | {
      kind: 'results';
      /** undefined なら全部の開催 */
      occurrenceIds: number[] | undefined;
      /** 開催を上限で切ったか (切った時は口コミの件数を出さない。少なく見えるため) */
      truncated: boolean;
    }
  | { kind: 'unfiltered'; occurrenceIds: number[] }
  | { kind: 'latest' };

/** 口コミを引く時に渡す開催の id の数の上限 (URL を長くしすぎない)。超えた分は、並びの上から取る */
export const MAX_REVIEW_OCCURRENCE_IDS = 200;

export function reviewScope(result: SearchResult, hasFilters: boolean): ReviewScope {
  if (result.occurrences.length > 0) {
    if (result.terms.length === 0 && !hasFilters) {
      return { kind: 'results', occurrenceIds: undefined, truncated: false };
    }
    return {
      kind: 'results',
      occurrenceIds: result.occurrences
        .slice(0, MAX_REVIEW_OCCURRENCE_IDS)
        .map(occurrence => occurrence.id),
      truncated: result.occurrences.length > MAX_REVIEW_OCCURRENCE_IDS,
    };
  }
  if (hasFilters && result.matchedIds.length > 0) {
    return { kind: 'unfiltered', occurrenceIds: result.matchedIds.slice(0, MAX_REVIEW_OCCURRENCE_IDS) };
  }
  return { kind: 'latest' };
}

/**
 * 「口コミをもっと見る」で作品の口コミへ送る時の、その作品の slug。
 * 当たった作品 (大きいカードと小さいカードを合わせて) がちょうど 1 つの時だけ。それ以外は null (新着の口コミへ)
 */
export function singleMatchedTitleSlug(result: SearchResult): string | null {
  const titles = result.exactTitle ? [result.exactTitle, ...result.titles] : result.titles;
  return titles.length === 1 ? titles[0].slug : null;
}
