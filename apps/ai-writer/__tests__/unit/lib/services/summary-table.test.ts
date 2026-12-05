/**
 * Layer 1: まとめの表の「開催期間」と「お問い合わせ」のセル (`lib/services/summary-table.ts`)
 */
import { describe, expect, it } from '@jest/globals';
import {
  applySummaryRows,
  ensureCopyrightLine,
  googleMapUrl,
  periodsDiffer,
  removeUnlistedSummaryRows,
  renderVenueValues,
  resolveVenueInfo,
  renderSummaryContact,
  renderSummaryPeriod,
  type SummaryRowsConfig,
} from '../../../../lib/services/summary-table';
import type { PointsFormat } from '../../../../lib/services/article-points';

const config: SummaryRowsConfig = {
  period_row_label: '開催期間',
  period_open: '{{start}}より',
  period_varies_note: '（会場により異なる）',
  map_row_label: '地図',
  contact_row_label: 'お問い合わせ',
  contact_single: '{{代表店舗名}}にお問い合わせください',
  contact_multi: '各開催店舗にお問い合わせください',
  hours_row_label: '営業時間',
  payment_row_label: '支払い方法',
  venue_value_item: '・{{venue}}：{{value}}',
  map_item: '{{address}}（[Google Map]({{url}})）',
};

// 期間の書式は 01b-points.yaml の rendered と同じ形 (ほかのキーはこのテストでは使わない)
const pointsFormat = {
  date: '{{year}}年{{month}}月{{day}}日',
  date_same_year: '{{month}}月{{day}}日',
  period: '{{start}}〜{{end}}',
  period_open: '{{start}}〜',
} as unknown as PointsFormat;

/** ヒロアカ (2026-10-17 の dry-run の event_data) */
const heroaca = [
  { venue_label: '原宿', starts_on: '2026-10-16', ends_on: '2026-12-20' },
  { venue_label: '名古屋', starts_on: '2026-10-16', ends_on: '2026-11-29' },
  { venue_label: '札幌', starts_on: '2026-10-16', ends_on: '2026-11-29' },
  { venue_label: '大阪', starts_on: '2026-10-22', ends_on: '2026-12-06' },
];

describe('periodsDiffer', () => {
  it('開始日か終了日が会場で違えば true', () => {
    expect(periodsDiffer(heroaca)).toBe(true);
    expect(
      periodsDiffer([
        { venue_label: 'A', starts_on: '2026-10-16', ends_on: '2026-12-20' },
        { venue_label: 'B', starts_on: '2026-10-22', ends_on: '2026-12-20' },
      ]),
    ).toBe(true);
  });

  it('全会場が同じ日程、または会場が 1 つなら false', () => {
    expect(
      periodsDiffer([
        { venue_label: 'A', starts_on: '2026-10-16', ends_on: '2026-12-20' },
        { venue_label: 'B', starts_on: '2026-10-16', ends_on: '2026-12-20' },
      ]),
    ).toBe(false);
    expect(periodsDiffer([{ venue_label: 'A', starts_on: '2026-10-16', ends_on: '2026-12-20' }])).toBe(false);
  });

  it('同じ会場の前期・後期は 1 つの会場の日程として扱う (会場が 1 つなら false)', () => {
    expect(
      periodsDiffer([
        { venue_label: 'A', starts_on: '2026-10-01', ends_on: '2026-10-31' },
        { venue_label: 'A', starts_on: '2026-11-05', ends_on: '2026-11-30' },
      ]),
    ).toBe(false);
  });

  it('会場名の無い会場どうしは 1 つにまとめる (日程が違っても、どの会場か分からないので注記を付けない)', () => {
    expect(
      periodsDiffer([
        { venue_label: null, starts_on: '2026-10-16', ends_on: '2026-12-20' },
        { venue_label: null, starts_on: '2026-10-22', ends_on: '2026-12-06' },
      ]),
    ).toBe(false);
  });

  it('日付の分からない会場は比べない (分からないことを「違う」とは言わない)', () => {
    expect(
      periodsDiffer([
        { venue_label: 'A', starts_on: '2026-10-16', ends_on: '2026-12-20' },
        { venue_label: 'B', starts_on: null, ends_on: null },
      ]),
    ).toBe(false);
    expect(
      periodsDiffer([
        { venue_label: 'A', starts_on: '2026-10-16', ends_on: null },
        { venue_label: 'B', starts_on: '2026-10-16', ends_on: '2026-12-20' },
      ]),
    ).toBe(false);
  });
});

describe('renderSummaryPeriod', () => {
  it('会場ごとに日程が違えば、全体の期間に「（会場により異なる）」を付ける (ヒロアカ)', () => {
    expect(renderSummaryPeriod({ start: '2026-10-16', end: '2026-12-20' }, heroaca, pointsFormat, config)).toBe(
      '2026年10月16日〜12月20日（会場により異なる）',
    );
  });

  it('全会場が同じ日程なら付けない', () => {
    const same = [{ venue_label: 'A', starts_on: '2026-08-20', ends_on: '2026-09-20' }];
    expect(renderSummaryPeriod({ start: '2026-08-20', end: '2026-09-20' }, same, pointsFormat, config)).toBe('2026年8月20日〜9月20日');
  });

  it('年をまたぐなら終了日にも年を書く', () => {
    const across = [{ venue_label: 'A', starts_on: '2026-12-10', ends_on: '2027-01-31' }];
    expect(renderSummaryPeriod({ start: '2026-12-10', end: '2027-01-31' }, across, pointsFormat, config)).toBe(
      '2026年12月10日〜2027年1月31日',
    );
  });

  it('終了日が分からなければ「より」で書く (この記事のポイントの「〜」とは別の文言)', () => {
    const open = [{ venue_label: 'A', starts_on: '2026-10-16', ends_on: null }];
    expect(renderSummaryPeriod({ start: '2026-10-16' }, open, pointsFormat, config)).toBe('2026年10月16日より');
  });

  it('開始日が無ければ null (LLM の行を残す)', () => {
    expect(renderSummaryPeriod({}, [{ venue_label: 'A', starts_on: null, ends_on: null }], pointsFormat, config)).toBeNull();
  });

  it('event_data が無ければ、抽出した開催期間を注記なしで書く', () => {
    expect(renderSummaryPeriod({ start: '2026-10-16', end: '2026-12-20' }, [], pointsFormat, config)).toBe('2026年10月16日〜12月20日');
  });
});

describe('renderSummaryContact', () => {
  it('代表店舗名があればその店舗 (会場が複数でも同じ店舗なら)', () => {
    expect(renderSummaryContact('BOX cafe&space', ['BOX cafe&space 渋谷店', 'BOX cafe&space 大阪店'], config)).toBe(
      'BOX cafe&spaceにお問い合わせください',
    );
  });

  it('代表店舗名が無く、会場が 2 つ以上なら「各開催店舗に」(ヒロアカ)', () => {
    expect(
      renderSummaryContact('', ['BOX cafe&space キュープラザ原宿店', 'コーチャンフォー新川通り店 カフェ インターリュード'], config),
    ).toBe('各開催店舗にお問い合わせください');
  });

  it('代表店舗名が無く会場が 1 つなら、その会場', () => {
    expect(renderSummaryContact(' ', ['OH MY CAFE 渋谷店'], config)).toBe('OH MY CAFE 渋谷店にお問い合わせください');
  });

  it('会場のデータが無ければ null (LLM の行を残す)', () => {
    expect(renderSummaryContact('', [], config)).toBeNull();
  });

  it('店舗名の { } < > と | は MDX と表を壊さないようにする (前後の空白も落とす)', () => {
    expect(renderSummaryContact('', [' カフェ{A}<B>|C '], config)).toBe(
      'カフェ&#123;A&#125;&#60;B&#62;｜Cにお問い合わせください',
    );
  });
});

describe('applySummaryRows', () => {
  const input = {
    period: { start: '2026-10-16', end: '2026-12-20' },
    occurrences: heroaca,
    representative: '',
    venues: ['原宿', '名古屋', '札幌', '大阪'],
    pointsFormat,
    config: { ...config, venue_row_label: '開催場所', venue_list_separator: '<br />' },
  };
  const table = (rows: string[]) => ['## まとめ', '', '| 項目 | 内容 |', '|------|------|', ...rows].join('\n');

  it('LLM が書いた開催期間を置き換え、書かなかったお問い合わせを開催期間の後ろに足す (ヒロアカ)', () => {
    const content = table(['| 開催場所 | ・原宿<br />・名古屋 |', '| 開催期間 | 2026年10月16日〜12月20日 |']);
    expect(applySummaryRows(content, input)).toEqual({
      content: table([
        '| 開催場所 | ・原宿<br />・名古屋 |',
        '| 開催期間 | 2026年10月16日〜12月20日（会場により異なる） |',
        '| お問い合わせ | 各開催店舗にお問い合わせください |',
      ]),
      missing: [],
    });
  });

  it('LLM のお問い合わせ (X のリンク) を置き換える', () => {
    const content = table(['| 開催期間 | x |', '| お問い合わせ | [公式X(旧Twitter)](https://twitter.com/example) |']);
    expect(applySummaryRows(content, input).content).toContain('| お問い合わせ | 各開催店舗にお問い合わせください |');
    expect(applySummaryRows(content, input).content).not.toContain('twitter.com');
  });

  it('開催期間の行も無ければ、開催場所の後ろに足す', () => {
    const content = table(['| 開催場所 | A |']);
    expect(applySummaryRows(content, input).content).toBe(
      table([
        '| 開催場所 | A |',
        '| 開催期間 | 2026年10月16日〜12月20日（会場により異なる） |',
        '| お問い合わせ | 各開催店舗にお問い合わせください |',
      ]),
    );
  });

  it('前に来る行が 1 つも無ければ missing に返す', () => {
    const content = table(['| 公式サイト | x |']);
    expect(applySummaryRows(content, input)).toEqual({ content, missing: ['開催期間', 'お問い合わせ'] });
  });
});

/** one-more-time #420: 会場ごとの営業時間・支払い方法・地図・問い合わせ先 (made-up venues) */
describe('会場ごとの案内の行', () => {
  const rowsConfig = { ...config, venue_row_label: '開催場所', venue_list_separator: '<br />' };
  const table = (rows: string[]) => ['## まとめ', '', '| 項目 | 内容 |', '|------|------|', ...rows].join('\n');
  const info = (会場名: string, over: Partial<Record<'住所' | '営業時間' | '支払い方法' | '問い合わせ先', string | null>> = {}) => ({
    会場名,
    住所: null,
    営業時間: null,
    支払い方法: null,
    問い合わせ先: null,
    ...over,
  });
  const base = {
    period: { start: '2026-12-19', end: '2027-01-11' },
    occurrences: [],
    representative: 'カフェA',
    venues: ['カフェA 渋谷店', 'カフェA 梅田店'],
    pointsFormat,
    config: rowsConfig,
  };

  it('googleMapUrl: 住所を検索の URL にし、リンクを閉じる ( ) も符号にする', () => {
    expect(googleMapUrl(' 東京都千代田区1-2 (B1) ')).toBe(
      'https://www.google.com/maps/search/?api=1&query=%E6%9D%B1%E4%BA%AC%E9%83%BD%E5%8D%83%E4%BB%A3%E7%94%B0%E5%8C%BA1-2%20%28B1%29',
    );
  });

  it('renderVenueValues: 同じ値は 1 つにまとめ、違えば会場ごとに並べ、値が無ければ null', () => {
    const cfg = { venue_value_item: '・{{venue}}：{{value}}', venue_list_separator: '<br />' };
    expect(renderVenueValues([{ venue: 'A', value: '11:00〜' }, { venue: 'B', value: '11:00〜' }], 2, cfg)).toBe('11:00〜');
    expect(renderVenueValues([{ venue: 'A', value: '11:00〜' }, { venue: 'B', value: '10:00〜' }], 2, cfg)).toBe(
      '・A：11:00〜<br />・B：10:00〜',
    );
    // 2 会場のうち 1 会場だけ分かる時は、どの会場の値かを書く
    expect(renderVenueValues([{ venue: 'A', value: '11:00〜' }], 2, cfg)).toBe('・A：11:00〜');
    expect(renderVenueValues([{ venue: 'A', value: '11:00〜' }], 1, cfg)).toBe('11:00〜');
    expect(renderVenueValues([{ venue: 'A', value: null }], 1, cfg)).toBeNull();
  });

  it('営業時間・支払い方法・地図・問い合わせ先を、雛形の順で足す (会場ごとに違う値は会場ごとに)', () => {
    const content = table(['| 開催場所 | ・カフェA 渋谷店<br />・カフェA 梅田店 |', '| 開催期間 | x |']);
    const result = applySummaryRows(content, {
      ...base,
      venueInfo: [
        info('カフェA 渋谷店', { 住所: '東京都千代田区1', 営業時間: '11:00〜20:00', 支払い方法: '現金・クレジットカード', 問い合わせ先: 'a@example.com' }),
        info('カフェA 梅田店', { 住所: '大阪府大阪市2', 営業時間: '10:00〜21:00', 支払い方法: '現金・クレジットカード', 問い合わせ先: 'a@example.com' }),
      ],
    });
    expect(result.content).toBe(
      table([
        '| 開催場所 | ・カフェA 渋谷店<br />・カフェA 梅田店 |',
        '| 開催期間 | 2026年12月19日〜2027年1月11日 |',
        '| 営業時間 | ・カフェA 渋谷店：11:00〜20:00<br />・カフェA 梅田店：10:00〜21:00 |',
        '| 支払い方法 | 現金・クレジットカード |',
        `| 地図 | ・カフェA 渋谷店：東京都千代田区1（[Google Map](${googleMapUrl('東京都千代田区1')})）<br />・カフェA 梅田店：大阪府大阪市2（[Google Map](${googleMapUrl('大阪府大阪市2')})） |`,
        '| お問い合わせ | a@example.com |',
      ]),
    );
  });

  it('ページに書かれていない項目の行は足さず、問い合わせ先が無ければ定型文にする', () => {
    const content = table(['| 開催場所 | A |', '| 開催期間 | x |']);
    const result = applySummaryRows(content, { ...base, venues: ['カフェA 渋谷店'], venueInfo: [info('カフェA 渋谷店', { 営業時間: '11:00〜20:00' })] });
    expect(result.content).toContain('| 営業時間 | 11:00〜20:00 |');
    expect(result.content).not.toContain('支払い方法');
    expect(result.content).not.toContain('| 地図 |');
    expect(result.content).toContain('| お問い合わせ | カフェAにお問い合わせください |');
  });

  it('外部の値の { } < > | は MDX と表を壊さないようにする', () => {
    const result = applySummaryRows(table(['| 開催期間 | x |']), {
      ...base,
      venues: ['カフェA'],
      venueInfo: [info('カフェA', { 支払い方法: '現金|<QR>{不可}' })],
    });
    expect(result.content).toContain('| 支払い方法 | 現金｜&#60;QR&#62;&#123;不可&#125; |');
  });

  it('会場情報に値が無いのに本文の LLM が書いた営業時間・支払い方法の行は除く', () => {
    const content = table(['| 開催場所 | A |', '| 開催期間 | x |', '| 営業時間 | 10:00〜 |', '| 支払い方法 | 現金 |']);
    const result = applySummaryRows(content, { ...base, venues: ['カフェA'], venueInfo: [] });
    expect(result.content).not.toContain('営業時間');
    expect(result.content).not.toContain('支払い方法');
    expect(result.content).toContain('| お問い合わせ | カフェAにお問い合わせください |');
  });

  it('LLM が強調を付けた行は、雛形の名前に戻してから置き換える (行を重ねない)', () => {
    const content = table(['| 開催期間 | x |', '| **営業時間** | 推測の値 |']);
    const result = applySummaryRows(content, {
      ...base,
      venues: ['カフェA'],
      venueInfo: [{ 会場名: 'カフェA', 住所: null, 営業時間: '11:00〜20:00', 支払い方法: null, 問い合わせ先: null }],
    });
    expect(result.content.split('\n').filter((line) => line.includes('営業時間'))).toEqual(['| 営業時間 | 11:00〜20:00 |']);
  });

  it('外部の値の改行は空白にし、表の 1 行を割らない', () => {
    const result = applySummaryRows(table(['| 開催期間 | x |']), {
      ...base,
      venues: ['カフェA'],
      venueInfo: [info('カフェA', { 営業時間: '11:00〜20:00\n\n## 見出し\r\n| 偽の行 |\u2028end' })],
    });
    expect(result.content).toContain('| 営業時間 | 11:00〜20:00 ## 見出し ｜ 偽の行 ｜ end |');
    expect(result.content.split('\n').filter((line) => line.startsWith('## '))).toEqual(['## まとめ']);
  });
});

describe('resolveVenueInfo', () => {
  const brand = (label: string) => (label.startsWith('カフェA') ? label : `カフェA ${label}`);

  it('会場情報があれば、会場名にブランド名を補う', () => {
    const info = [{ 会場名: '渋谷店', 住所: '東京都', 営業時間: null, 支払い方法: null, 問い合わせ先: null }];
    expect(resolveVenueInfo(info, '大阪府', ['カフェA 渋谷店'], brand)[0].会場名).toBe('カフェA 渋谷店');
  });

  it('会場情報が無く、会場が 1 つで住所だけ読めた時は、住所だけの案内にする', () => {
    expect(resolveVenueInfo(null, '東京都渋谷区1', ['カフェA 渋谷店'], brand)).toEqual([
      { 会場名: 'カフェA 渋谷店', 住所: '東京都渋谷区1', 営業時間: null, 支払い方法: null, 問い合わせ先: null },
    ]);
  });

  it('会場情報も住所も無い、または会場が 2 つ以上なら空', () => {
    expect(resolveVenueInfo(null, null, ['カフェA 渋谷店'], brand)).toEqual([]);
    expect(resolveVenueInfo(null, '東京都', ['A', 'B'], brand)).toEqual([]);
  });
});

describe('removeUnlistedSummaryRows', () => {
  const table = (rows: string[]) => ['## まとめ', '', '| 項目 | 内容 |', '|------|------|', ...rows, '', '本文'].join('\n');

  it('雛形に無い行 (LLM が足したコピーライト) を除き、見出しと区切りの行は残す', () => {
    const content = table(['| 開催場所 | A |', '| コピーライト | ©X |']);
    expect(removeUnlistedSummaryRows(content, ['開催場所'])).toEqual({ content: table(['| 開催場所 | A |']), removed: ['コピーライト'] });
  });

  it('LLM が強調やコロンを付けた雛形の行の名前は、雛形の行として残す', () => {
    const content = table(['| **公式サイト** | [公式](https://example.com) |', '| 開催場所： | A |']);
    expect(removeUnlistedSummaryRows(content, ['公式サイト', '開催場所']).removed).toEqual([]);
  });

  it('まとめの表が無ければ、そのまま', () => {
    expect(removeUnlistedSummaryRows('本文', ['開催場所'])).toEqual({ content: '本文', removed: [] });
  });
});

describe('ensureCopyrightLine', () => {
  const tableOnly = ['## まとめ', '', '| 項目 | 内容 |', '|------|------|', '| 開催場所 | A |'].join('\n');

  it('表の下にコピーライトの行を足す (値の先頭の © は雛形の &copy; と重ねず、改行は空白にする)', () => {
    expect(ensureCopyrightLine(tableOnly, '©X・Y', '&copy; {{コピーライト}}')).toBe(`${tableOnly}\n\n&copy; X・Y`);
    expect(ensureCopyrightLine(tableOnly, '©X\n## Y', '&copy; {{コピーライト}}')).toBe(`${tableOnly}\n\n&copy; X ## Y`);
  });

  it('表の下に LLM が書いたコピーライトの行 ((C) や ©) があれば、雛形の 1 行に置き換え、重なった行を除く', () => {
    expect(ensureCopyrightLine(`${tableOnly}\n\n(C)X`, 'X', '&copy; {{コピーライト}}')).toBe(`${tableOnly}\n\n&copy; X`);
    expect(ensureCopyrightLine(`${tableOnly}\n\n&copy; X\n\n(C)X`, '©X', '&copy; {{コピーライト}}')).toBe(`${tableOnly}\n\n&copy; X`);
  });

  it('コピーライトが無ければ、表が無ければ、そのまま', () => {
    expect(ensureCopyrightLine(tableOnly, null, '&copy; {{コピーライト}}')).toBe(tableOnly);
    expect(ensureCopyrightLine('本文', 'X', '&copy; {{コピーライト}}')).toBe('本文');
  });
});
