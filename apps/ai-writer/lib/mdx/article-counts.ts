/**
 * 記事 (MDX) に載っている会場・メニュー・グッズ・ノベルティの数を数え、更新の前後で減っていないかを確かめる。
 *
 * 公開中の記事を作り直す (`pnpm debug:mdx --update <post_id>`) とき、作り直した記事のほうが情報が少なければ
 * PR を作らずに止める (BOSS 決定 2026-10-16。`--allow-shrink` で続ける)。
 *
 * 前後とも MDX の文字列から同じ規則で数える (片方だけ抽出結果から数えると、書式の違いで食い違う)。
 * - 会場: frontmatter の `event_data.occurrences` の件数
 * - メニュー・グッズ・ノベルティ: それぞれの節 (`## …メニュー` など) の品目の行。
 *   品目の見出し (`### …`)、表の行 (`<tr><th scope="row">` / Markdown の表)、箇条書き (`- …`) を数える。
 *   ノベルティは、導入の文 (「ノベルティー「A」「B」が…」) の品名が品目の行より多ければ、品名の数を数える (`noveltyItemLines`)
 *
 * 古い記事は品目を画像だけで載せている (`### メニューラインナップ` の下に画像) ことがあり、数が読めない。
 * 更新前の数が 0 の項目は「比べられない」として止めない (BOSS 決定 2026-10-17。減ったかは差分で人が確かめる)。
 */
import { parseFrontmatter } from './parse-frontmatter';
import { MENU_SECTION, NOVELTY_SECTION } from '../services/section-renderers';
import { GOODS_SECTION } from '../services/goods-list';

export type CountKey = 'venues' | 'menu' | 'goods' | 'novelty';

export type ArticleCounts = Record<CountKey, number>;

export const COUNT_LABELS: Record<CountKey, string> = {
  venues: '会場',
  menu: 'メニュー',
  goods: 'グッズ',
  novelty: 'ノベルティ',
};

const COUNT_KEYS: readonly CountKey[] = ['venues', 'menu', 'goods', 'novelty'];

/** 節の見出し。記事を書く側 (`section-renderers.ts` / `goods-list.ts`) と同じ正規表現を使う (1 行ずつ test する) */
export const SECTION_HEADINGS: Record<Exclude<CountKey, 'venues'>, RegExp> = {
  menu: MENU_SECTION,
  goods: GOODS_SECTION,
  novelty: NOVELTY_SECTION,
};

/**
 * 品目ではない `###` の見出し。今の書式の「その他参考画像」「グッズ一覧」と、公開中の古い記事にある見出し。
 * 完全一致にする (「来店特典」のような名前のノベルティを品目から落とさないため)。
 * Templates の sections/*.yaml に品目でない見出しを足したら、ここにも足す (足さないと品目として数える)。
 * 品目の入れ替え (1 つ消えて 1 つ増える) は数では分からない。差分で人が確かめる
 */
const STRUCTURAL_HEADINGS = new Set([
  'その他参考画像',
  'グッズ一覧',
  'ノベルティ',
  'ノベルティー',
  'メニューラインナップ',
  'グッズラインナップ',
  'メニュー注文特典',
]);

/** Markdown の表の区切りの行 (`|------|------|`) */
const TABLE_DIVIDER = /^\|[\s:|-]+\|$/;

/** 見出しに当たるすべての節の本文の行 (見出しの次の行から、次の `## ` の手前まで) */
export function sectionLines(body: string[], heading: RegExp): string[] {
  const lines: string[] = [];
  let inSection = false;
  for (const line of body) {
    if (line.startsWith('## ')) inSection = heading.test(line);
    else if (inSection) lines.push(line);
  }
  return lines;
}

/**
 * 節の品目の行 (前後の空白を除いたもの)。品目の見出し (`### …`)、HTML の表の行、箇条書き、Markdown の表の行。
 * Markdown の表は、区切りの行と、その直前の見出しの行を除く
 */
export function sectionItemLines(lines: readonly string[]): string[] {
  const items: string[] = [];
  let tableRows: string[] = [];
  const flushTable = () => {
    items.push(...tableRows);
    tableRows = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('|')) {
      // 区切りの行の直前の 1 行が表の見出しの行
      if (TABLE_DIVIDER.test(line)) tableRows.pop();
      else tableRows.push(line);
      continue;
    }
    flushTable();
    if (line.startsWith('### ')) {
      if (!STRUCTURAL_HEADINGS.has(line.slice(4).trim())) items.push(line);
    } else if (line.startsWith('<tr><th scope="row">')) {
      items.push(line);
    } else if (line.startsWith('- ') && !line.startsWith('- ※')) {
      // 「- ※価格は税込」のような注意書きは品目ではない
      items.push(line);
    }
  }
  flushTable();
  return items;
}

/** 節の品目の数 */
export function countSectionItems(lines: readonly string[]): number {
  return sectionItemLines(lines).length;
}

/** ノベルティの導入の文の、品名の並びの始まり (Templates の sections/03-novelty.yaml の rendered.sentence の「ノベルティー「」) */
const NOVELTY_SENTENCE_START = /ノベルティー?(?=「)/;

/**
 * `text` の先頭から続く「…」の並びを読む。品名の中の「」(「ポストカード「A」ver.」) は、括弧の対応を数えて 1 つの品名に含める。
 * 括弧が閉じなければ null
 */
function bracketedNames(text: string): string[] | null {
  const names: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (depth === 0) {
      if (char !== '「') break;
      depth = 1;
      current = '';
      continue;
    }
    if (char === '「') depth += 1;
    if (char === '」') depth -= 1;
    if (depth === 0) names.push(current);
    else current += char;
  }
  return depth === 0 && names.length > 0 ? names : null;
}

/**
 * ノベルティの節の導入の文に並ぶ品名 (文が無ければ null)。
 *
 * 画像が当たらなかった品目は見出しを出さない (one-more-time #421) ので、見出しを数えると品目が減って見える。
 * 品名は導入の文に必ず全部並ぶので、文があればそちらを数える (2026-12-02 BOSS 決定)。
 * Templates の rendered.sentence の言い回しを変えたら、NOVELTY_SENTENCE_START も直す (直さないと見出しを数える形に戻る)。
 * 画像の行 (alt に品名が入る) と見出しの行は見ない
 */
export function noveltySentenceNames(lines: readonly string[]): string[] | null {
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^[#<!|-]/.test(line)) continue;
    const match = NOVELTY_SENTENCE_START.exec(line);
    if (!match) continue;
    const rest = line.slice(match.index + match[0].length);
    // 括弧が閉じない品名 (「「ドリンク特典」) があれば、内側の「…」をそれぞれ 1 つの品名として読む (見出しの数に戻さない)
    const names = bracketedNames(rest) ?? [...rest.matchAll(/「([^「」]+)」/g)].map((m) => m[1]);
    const kept = names.filter((name) => name.trim());
    return kept.length > 0 ? kept : null;
  }
  return null;
}

/**
 * ノベルティの品目の行。数えるとき (`countArticleItems`) と品名を読むとき (`readArticleItems`) で同じものを使う。
 * 導入の文の品名が品目の行 (見出し・箇条書き) より多ければ、品名を見出しの形 (`### 品名`) にして返す。
 * 今の書式では見出しは文の品名の一部なので、文の品名になる。文の無い古い記事や、一部の品名だけを挙げた古い文
 * (LLM が書いたもの) では、品目の行になる
 */
export function noveltyItemLines(lines: readonly string[]): string[] {
  const itemLines = sectionItemLines(lines);
  const names = noveltySentenceNames(lines) ?? [];
  return names.length > itemLines.length ? names.map((name) => `### ${name}`) : itemLines;
}

/** frontmatter と本文を分ける (frontmatter が無ければ全体を本文とみなす) */
export function splitBody(mdx: string): string[] {
  const match = mdx.match(/^---\n[\s\S]*?\n---\n?/);
  return (match ? mdx.slice(match[0].length) : mdx).split('\n');
}

export function countArticleItems(mdx: string): ArticleCounts {
  const occurrences = parseFrontmatter(mdx)?.event_data?.occurrences;
  const body = splitBody(mdx);
  return {
    venues: Array.isArray(occurrences) ? occurrences.length : 0,
    menu: countSectionItems(sectionLines(body, SECTION_HEADINGS.menu)),
    goods: countSectionItems(sectionLines(body, SECTION_HEADINGS.goods)),
    novelty: noveltyItemLines(sectionLines(body, SECTION_HEADINGS.novelty)).length,
  };
}

export interface CountComparison {
  key: CountKey;
  label: string;
  before: number;
  after: number;
  /** 更新前の記事で数えられたか (0 なら比べない) */
  comparable: boolean;
  /** 比べられて、減った */
  shrunk: boolean;
}

export interface ShrinkCheck {
  comparisons: CountComparison[];
  /** どれかが減った */
  shrunk: boolean;
}

export function checkShrink(before: ArticleCounts, after: ArticleCounts): ShrinkCheck {
  const comparisons = COUNT_KEYS.map((key): CountComparison => {
    const comparable = before[key] > 0;
    return {
      key,
      label: COUNT_LABELS[key],
      before: before[key],
      after: after[key],
      comparable,
      shrunk: comparable && after[key] < before[key],
    };
  });
  return { comparisons, shrunk: comparisons.some((c) => c.shrunk) };
}

/**
 * 減っていて、--allow-shrink が無ければ、PR を作らない理由 (作ってよければ null)。
 * 画像は数える前 (MDX を組み立てる前) に R2 に上がっている
 */
export function shrinkStopMessage(check: ShrinkCheck, allowShrink: boolean): string | null {
  if (!check.shrunk || allowShrink) return null;
  const shrunk = describeShrinkCheck(check).filter((_, i) => check.comparisons[i].shrunk);
  return (
    `更新後の記事で減った項目があるため、PR を作りませんでした (${shrunk.join(' / ')})。` +
    '続けるには --allow-shrink を付ける (画像は R2 にアップロード済み。作り直すと同じものを使う)'
  );
}

/** ログと PR 本文に載せる 1 行ずつの説明 */
export function describeShrinkCheck(check: ShrinkCheck): string[] {
  return check.comparisons.map(({ label, before, after, comparable, shrunk }) => {
    if (!comparable) return `${label}: 比べられない (更新前の記事で数が読めない。更新後 ${after})`;
    if (shrunk) return `${label}: ${before} → ${after} (減った)`;
    return `${label}: ${before} → ${after}`;
  });
}
