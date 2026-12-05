/**
 * まとめの表の「開催期間」と「お問い合わせ」のセルを、会場のデータからコードで組み立てる (2026-10-17 BOSS 決定)。
 *
 * 本文の LLM に雛形 (`sections/05-summary.yaml`) から書かせると、次のことが起きた (ヒロアカ):
 * - お問い合わせ: 運営元の違う会場がまざると代表店舗名が決まらず、LLM が抽出した TwitterURL (1 店舗の X) を入れた
 * - 開催期間: 会場ごとに日程が違うことを書かなかった
 *
 * 「開催場所」(`renderVenueList`、2026-10-15) と同じく、LLM が書いた行を置き換える。LLM が行を書かなかったときは、
 * 雛形の行の順で 1 つ前の行の後ろに足す (`applySummaryRows` → `upsertSummaryRow`)。
 * 文言は Templates の `05-summary.yaml` の `rendered` (YAML が SoT)。ここは組み立てだけを行う。
 */
import type { VenueInfo } from '@revolution/schemas/extraction-response';
import type { EventDataOccurrence } from '@revolution/schemas/mdx-frontmatter';
import { escapeMdxText } from '@/lib/utils/mdx-safety';
import { fillTemplate, safeTableCell, singleLine, tableCell, upsertSummaryRow } from './section-renderers';
import { formatPeriod, type PointsFormat } from './article-points';

/** `sections/05-summary.yaml` の `rendered` のうち、開催期間とお問い合わせの行の文言 */
export const SUMMARY_ROWS_KEYS = [
  'period_row_label',
  'period_open',
  'period_varies_note',
  'map_row_label',
  'contact_row_label',
  'contact_single',
  'contact_multi',
  'hours_row_label',
  'payment_row_label',
  'venue_value_item',
  'map_item',
] as const;

export type SummaryRowsConfig = Record<(typeof SUMMARY_ROWS_KEYS)[number], string>;

type OccurrencePeriod = Pick<EventDataOccurrence, 'venue_label' | 'starts_on' | 'ends_on'>;

/**
 * 会場ごとに開始日か終了日が違うか。会場ごとの日程 (同じ会場の前期・後期はまとめて 1 つ) を比べる。
 * 日付の分からない会場・日付は比べない (分からないことを「違う」とは言えないため)。会場名の無い会場どうしも 1 つにまとめる (同じ理由)。
 * 見るのは event_data だけ。期間を抽出の開催期間で補ったときも、注記は event_data で日程の違いが分かったときだけ付ける
 */
export function periodsDiffer(occurrences: readonly OccurrencePeriod[]): boolean {
  const byVenue = new Map<string, { starts: Set<string>; ends: Set<string> }>();
  for (const o of occurrences) {
    const label = o.venue_label ?? '';
    if (!byVenue.has(label)) byVenue.set(label, { starts: new Set(), ends: new Set() });
    const venue = byVenue.get(label)!;
    if (o.starts_on) venue.starts.add(o.starts_on);
    if (o.ends_on) venue.ends.add(o.ends_on);
  }
  // 会場ごとの日付の組 (分かっている日付だけ) が 2 通り以上あれば、違う
  const differ = (pick: 'starts' | 'ends') => {
    const known = [...byVenue.values()].filter((v) => v[pick].size > 0);
    return new Set(known.map((v) => [...v[pick]].sort().join(','))).size > 1;
  };
  return differ('starts') || differ('ends');
}

/**
 * 「開催期間」のセル。期間は全会場の和集合 (`extractEventFactCardFields` の値。この記事のポイントと同じ) で、
 * 日付の書式は `01b-points.yaml` の rendered と同じ。終わりの分からないときだけ `period_open` で書く。
 * 会場ごとに日程が違えば `period_varies_note` を付ける。開始日が無ければ null (LLM の行をそのまま残す)
 */
export function renderSummaryPeriod(
  period: { start?: string; end?: string },
  occurrences: readonly OccurrencePeriod[],
  pointsFormat: PointsFormat,
  config: SummaryRowsConfig,
): string | null {
  const text = formatPeriod(period, { ...pointsFormat, period_open: config.period_open });
  if (!text) return null;
  return periodsDiffer(occurrences) ? `${text}${config.period_varies_note}` : text;
}

/**
 * 「お問い合わせ」のセル。代表店舗名 (無ければ会場が 1 つのときはその会場) があれば `contact_single`、
 * 会場が 2 つ以上で代表が決まらなければ `contact_multi`。会場のデータが無ければ null (LLM の行をそのまま残す)。
 * 店舗名は外部のページから読んだ値なので、MDX の式として評価されないようにし、表の区切りの | も全角にする
 */
export function renderSummaryContact(
  representative: string,
  venues: readonly string[],
  config: SummaryRowsConfig,
): string | null {
  const store = representative.trim() || (venues.length === 1 ? venues[0].trim() : '');
  if (store) return fillTemplate(config.contact_single, { 代表店舗名: safeTableCell(store) });
  return venues.length >= 2 ? config.contact_multi : null;
}

/**
 * 住所から Google マップの検索の URL を作る (one-more-time #420。AI に作らせない)。
 * Maps URLs の検索の形 (`https://www.google.com/maps/search/?api=1&query=…`)。
 * encodeURIComponent が残す ( ) は、Markdown のリンクを閉じてしまうので符号にする
 */
export function googleMapUrl(address: string): string {
  const query = encodeURIComponent(address.trim()).replace(/\(/g, '%28').replace(/\)/g, '%29');
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}


/**
 * 会場ごとの値を 1 つのセルにする。値のある会場が無ければ null。会場が 1 つか、すべての会場が同じ値なら値だけ。
 * それ以外は `venue_value_item` (「・会場名：値」) を `venue_list_separator` で並べる (値の無い会場は書かない)。
 * `values` は安全にした後の文 (地図の行はリンクを含むため、呼び出し側で組み立てる)
 */
export function renderVenueValues(
  values: ReadonlyArray<{ venue: string; value: string | null }>,
  venueCount: number,
  config: Pick<SummaryRowsConfig, 'venue_value_item'> & { venue_list_separator: string },
): string | null {
  const known = values.filter((v): v is { venue: string; value: string } => !!v.value);
  if (known.length === 0) return null;
  const allSame = new Set(known.map((v) => v.value)).size === 1;
  if (venueCount <= 1 || (allSame && known.length >= venueCount)) return known[0].value;
  return known
    .map((v) => fillTemplate(config.venue_value_item, { venue: safeTableCell(v.venue), value: v.value }))
    .join(config.venue_list_separator);
}

/** 会場ごとの案内のうち 1 項目を、安全にした値の並びにする */
function infoValues(venueInfo: readonly VenueInfo[], render: (info: VenueInfo) => string | null) {
  return venueInfo.map((info) => ({ venue: info.会場名, value: render(info) }));
}

/** 会場情報の 1 項目を、表のセルとして安全にした値にする */
function safeField(pick: (info: VenueInfo) => string | null) {
  return (info: VenueInfo) => {
    const value = pick(info);
    return value ? safeTableCell(value) : null;
  };
}

/**
 * まとめの表に使う会場ごとの案内。抽出の `会場情報` の会場名を `brandLabel` (ブランド名を補う) で揃える。
 * `会場情報` が無く、会場が 1 つで `店舗の住所` だけ読めた時は、その住所だけの案内にする (地図の行を作るため)
 */
export function resolveVenueInfo(
  venueInfo: readonly VenueInfo[] | null | undefined,
  storeAddress: string | null | undefined,
  venues: readonly string[],
  brandLabel: (label: string) => string,
): VenueInfo[] {
  if (venueInfo) return venueInfo.map((info) => ({ ...info, 会場名: brandLabel(info.会場名) }));
  if (!storeAddress || venues.length !== 1) return [];
  return [{ 会場名: venues[0], 住所: storeAddress, 営業時間: null, 支払い方法: null, 問い合わせ先: null }];
}

/** 表のセルとして安全にする (文言は YAML の固定文と日付だが、YAML に | が入っても表を壊さない) */
function cellOrNull(value: string | null): string | null {
  return value === null ? null : tableCell(value);
}

export interface SummaryRowsInput {
  /** 全体の開催期間 (`extractEventFactCardFields` の値) */
  period: { start?: string; end?: string };
  occurrences: readonly OccurrencePeriod[];
  /** `storeContext.代表店舗名` */
  representative: string;
  /** `storeContext.会場一覧` */
  venues: readonly string[];
  pointsFormat: PointsFormat;
  /** 会場ごとの案内 (抽出の `会場情報`。会場名はブランド名を補った後の物)。無ければ営業時間・支払い方法・地図の行は書かない */
  venueInfo?: readonly VenueInfo[] | null;
  config: SummaryRowsConfig & { venue_row_label: string; venue_list_separator: string };
}

/**
 * まとめの表の「開催期間」と「お問い合わせ」を書く。値が作れない行は LLM の行のまま。
 * 行が無ければ、雛形の行の順 (開催場所 → 開催期間 → 地図 → お問い合わせ) で前にある行のうち、最も近い行の後ろに足す。
 * 書けなかった行の名前を `missing` に返す (前の行も無かったとき)
 */
export function applySummaryRows(content: string, input: SummaryRowsInput): { content: string; missing: string[] } {
  const { config } = input;
  const order = [
    config.venue_row_label,
    config.period_row_label,
    config.hours_row_label,
    config.payment_row_label,
    config.map_row_label,
    config.contact_row_label,
  ];
  const venueInfo = input.venueInfo ?? [];
  const venueCount = Math.max(input.venues.length, venueInfo.length);
  const byVenue = (render: (info: VenueInfo) => string | null) => renderVenueValues(infoValues(venueInfo, render), venueCount, config);
  // 地図: 住所と、住所から作った Google マップのリンク (one-more-time #420)
  const mapCell = (info: VenueInfo) =>
    info.住所 ? fillTemplate(config.map_item, { address: safeTableCell(info.住所), url: googleMapUrl(info.住所) }) : null;
  const rows: Array<[label: string, value: string | null]> = [
    // event_data が無ければ抽出した開催期間 (この記事のポイントと同じ値)。開始日が分からなければ LLM の行のまま
    [config.period_row_label, cellOrNull(renderSummaryPeriod(input.period, input.occurrences, input.pointsFormat, config))],
    // 営業時間・支払い方法: ページに書かれている時だけ行を足す (定型文で埋めない。one-more-time #420)
    [config.hours_row_label, byVenue(safeField((info) => info.営業時間))],
    [config.payment_row_label, byVenue(safeField((info) => info.支払い方法))],
    [config.map_row_label, byVenue(mapCell)],
    // 問い合わせ先がページに書かれていればそれを、無ければ定型文。会場のデータも代表店舗名も無ければ LLM の行のまま
    [
      config.contact_row_label,
      byVenue(safeField((info) => info.問い合わせ先)) ?? cellOrNull(renderSummaryContact(input.representative, input.venues, config)),
    ],
  ];
  // LLM が強調やコロンを付けた行の名前を雛形の形に戻す (行の照合 `upsertSummaryRow` は名前の完全一致のため)
  let result = canonicalizeSummaryRowLabels(content);
  const missing: string[] = [];
  // 営業時間・支払い方法の行は会場情報から書くだけ。値が無いのに本文の LLM が書いた行は除く (定型文・推測で埋めない)
  const emptyCodeRows = rows
    .filter(([label, value]) => (label === config.hours_row_label || label === config.payment_row_label) && !value)
    .map(([label]) => label);
  result = filterSummaryRows(result, (label) => !emptyCodeRows.includes(label)).content;
  for (const [label, value] of rows) {
    if (!label || !value) continue;
    // 行の名前が順の一覧に無い (設定の誤り) ときは足さない (置き換えだけ)
    const at = order.indexOf(label);
    const after = at > 0 ? order.slice(0, at).reverse() : [];
    const upserted = upsertSummaryRow(result, label, value, after);
    if (upserted.status === 'missing') missing.push(label);
    result = upserted.content;
  }
  return { content: result, missing };
}

/** `sections/05-summary.yaml` の `rendered` のうち、表の行の一覧とコピーライトの行 (one-more-time #445 の Q7) */
export const SUMMARY_TABLE_KEYS = ['table_row_labels', 'copyright_line'] as const;

export interface SummaryTableConfig {
  /** まとめの表に置いてよい行の名前 (雛形の行と、Revolution が足す行) */
  table_row_labels: string[];
  /** 表の下に置くコピーライトの行。`{{コピーライト}}` に値が入る */
  copyright_line: string;
}

/** まとめの表 (記事の最後の、`| 項目 | 内容 |` の見出しの行から始まる表) の行の範囲。無ければ null */
function summaryTableRange(lines: readonly string[]): { top: number; bottom: number } | null {
  const top = lines.findLastIndex((line) => /^\|[ \t]*項目[ \t]*\|[ \t]*内容[ \t]*\|?[ \t]*$/.test(line));
  if (top === -1) return null;
  let bottom = top;
  while (bottom < lines.length - 1 && lines[bottom + 1].startsWith('|')) bottom++;
  return { top, bottom };
}

/**
 * まとめの表の行 (見出しの行と区切りの行を除く) を、`edit` が返す行に置き換える。表が無ければ null
 */
function editSummaryRows(content: string, edit: (rows: string[]) => string[]): string | null {
  const lines = content.split('\n');
  const range = summaryTableRange(lines);
  if (!range) return null;
  const head = lines.slice(range.top, range.top + 2);
  const rows = edit(lines.slice(range.top + 2, range.bottom + 1));
  return [...lines.slice(0, range.top), ...head, ...rows, ...lines.slice(range.bottom + 1)].join('\n');
}

/** まとめの表から、`keep` が false を返す名前の行を除く。除いた行の名前を返す */
function filterSummaryRows(content: string, keep: (label: string) => boolean): { content: string; removed: string[] } {
  const removed: string[] = [];
  const edited = editSummaryRows(content, (rows) =>
    rows.filter((line) => {
      const label = rowLabel(line);
      if (keep(label)) return true;
      removed.push(label);
      return false;
    }),
  );
  return { content: edited === null || removed.length === 0 ? content : edited, removed };
}

/** まとめの表の行の名前のセルを、強調やコロンを外した形にする (値のセルには触れない) */
function canonicalizeSummaryRowLabels(content: string): string {
  return (
    editSummaryRows(content, (rows) =>
      rows.map((line) => {
        const label = rowLabel(line);
        const cells = line.split('|');
        if (cells.length < 3 || cells[1].trim() === label) return line;
        cells[1] = ` ${label} `;
        return cells.join('|');
      }),
    ) ?? content
  );
}

/** 表の 1 行の最初のセル (行の名前)。LLM が付けた強調 (`**…**`)・末尾のコロン・全角の空白は外して比べる */
function rowLabel(line: string): string {
  const cell = line.replace(/^\|/, '').split('|')[0] ?? '';
  return cell
    .replace(/\*\*/g, '')
    .replace(/[:：]\s*$/, '')
    .replace(/^[\s　]+|[\s　]+$/g, '');
}

/**
 * まとめの表から、雛形に無い行を除く (本文の LLM が「コピーライト」の行などを足すため。2026-12-04 BOSS 決定)。
 * 表の見出しの行と区切りの行は残す。除いた行の名前を返す
 */
export function removeUnlistedSummaryRows(
  content: string,
  allowed: readonly string[],
): { content: string; removed: string[] } {
  return filterSummaryRows(content, (label) => allowed.includes(label));
}

/** コピーライトの記号 (`&copy;` / `©` / `(C)`)。この記号で始まる行がコピーライトの行 */
const COPYRIGHT_MARK = /^(?:&copy;|©|\(c\))/i;

/**
 * まとめの表の下のコピーライトを、雛形の 1 行 (`&copy; {{コピーライト}}`) にする。表の後ろにコピーライトの行が
 * あれば (本文の LLM が `(C)…` などで書いた物も) 最初の 1 行を置き換えて残りを除き、無ければ表の直後に足す。
 * コピーライトが無い、または表が無ければ何もしない
 */
export function ensureCopyrightLine(content: string, copyright: string | null | undefined, template: string): string {
  // 値の先頭の © は雛形の &copy; と重なるので外す
  const value = singleLine(copyright ?? '').replace(COPYRIGHT_MARK, '').trim();
  if (!value) return content;
  const lines = content.split('\n');
  const range = summaryTableRange(lines);
  if (!range) return content;
  const line = fillTemplate(template, { コピーライト: escapeMdxText(value) });
  const before = lines.slice(0, range.bottom + 1);
  const after = lines.slice(range.bottom + 1);
  const first = after.findIndex((l) => COPYRIGHT_MARK.test(l.trim()));
  if (first === -1) return [...before, '', line, ...after].join('\n');
  const rest = after.filter((l, index) => index <= first || !COPYRIGHT_MARK.test(l.trim()));
  rest[first] = line;
  // 除いた行の前後の空行が重ならないように、表の後ろだけ続く空行をまとめる (末尾の改行の有無は元のまま)
  const tail = rest.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, content.endsWith('\n') ? '\n' : '');
  return [...before, tail].join('\n');
}
