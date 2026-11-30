/**
 * サイト全体の検索 (`/search`) の、語と照合の対象の整え方 (Layer 1、純粋関数)。
 *
 * 表記のゆれを、語と照合の対象の両方に同じ関数を当てて吸収する (片方だけだと一致しない)。
 * 1. NFKC — 全角英数・全角空白・互換文字を寄せる (`ＯＨ　ＭＹ` → `OH MY`)
 * 2. 小文字化 — `OH MY CAFE` と `oh my cafe`
 * 3. カタカナをひらがなに — `コラボカフェ` と `こらぼかふぇ`
 * 4. 区切りの記号と空白を除く — `トイ・ストーリー` と `トイストーリー`、`OH MY CAFE` と `ohmycafe`
 * 5. 制御文字を除く — 照合の対象の欄の区切り (`search.ts`) に使う文字を、語に入れさせない
 *
 * 長音 (ー) は残す (`カフェー` と `カフェ` は別の語として扱う)。
 */

import { MAX_SEARCH_QUERY_LENGTH } from './constants';

export { MAX_SEARCH_QUERY_LENGTH };

/** 照合で無視する区切りの記号 (中点・スラッシュ・ハイフン・句読点・×) */
const SEPARATORS = /[\s・･/\\\-_.,、。×!?！？'"「」『』()（）［］[\]]|\p{Cc}/gu;

/** カタカナ (ァ〜ヶ) をひらがなに寄せる。ヷ〜ヺなどひらがなの無い文字はそのまま */
function toHiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, char => String.fromCharCode(char.charCodeAt(0) - 0x60));
}

/** 照合のために整える。語と照合の対象の両方に当てる */
export function normalizeForSearch(text: string): string {
  return toHiragana(text.normalize('NFKC').toLowerCase()).replace(SEPARATORS, '');
}

/** 入力の語を、前後の空白を除き、上限で切った形にする。空なら空文字 */
export function cleanQuery(raw: string | undefined | null): string {
  return (raw ?? '').normalize('NFKC').trim().slice(0, MAX_SEARCH_QUERY_LENGTH).trim();
}

/**
 * 入力を、照合に使う語の並びにする。空白 (全角を含む) で区切り、整えた後に空になる語と重複を落とす。
 * 例: 「呪術廻戦　大阪」→ ['呪術廻戦', '大阪']
 */
export function toSearchTerms(raw: string | undefined | null): string[] {
  const terms = cleanQuery(raw)
    .split(/\s+/)
    .map(normalizeForSearch)
    .filter(term => term !== '');
  return [...new Set(terms)];
}
