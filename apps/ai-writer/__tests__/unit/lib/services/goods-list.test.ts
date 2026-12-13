/**
 * Layer 1: グッズの一覧と、本文の文に並べるグッズ名 (`goods-list.ts`、2026-10-12)。
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { SubpageGoodsItem } from '@revolution/schemas/subpage-extraction-response';
import {
  goodsNamesForProse,
  hasGoodsSection,
  insertIntoGoodsSection,
  loadGoodsListConfig,
  renderGoodsList,
  type GoodsListConfig,
} from '@/lib/services/goods-list';

/** Templates の sections/04-goods.yaml の goods_list と同じ形 */
const CONFIG: GoodsListConfig = {
  prose_limit: 5,
  list_max_items: 3,
  heading: '### グッズ一覧',
  bullet: '- {{name}}{{#if price}} {{price}}{{/if}}{{#if sales}}（{{sales}}）{{/if}}',
  table_header: '| 品名 | 価格 | 販売 |',
  table_divider: '|------|------|------|',
  table_row: '| {{name}} | {{price}} | {{sales}} |',
  sales_labels: { store: '店舗', store_and_online: '店舗・オンライン', store_only: '店舗限定' },
  online_only_note: 'このほか、オンライン限定のグッズも販売される。',
  online_only_note_ended: 'ONLINE ONLY (ended)',
  item_heading: '### {{name}}{{#if price}} {{price}}{{/if}}',
  item_sales_line: '販売：{{sales}}',
  other_images_heading: '### その他参考画像',
};

const goods = (name: string, price: string | null, sales: SubpageGoodsItem['sales']): SubpageGoodsItem => ({
  name,
  price,
  sales,
});

describe('goodsNamesForProse', () => {
  it('文に並べるのは先頭の prose_limit 件まで', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(goodsNamesForProse(names, CONFIG)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(goodsNamesForProse(null, CONFIG)).toBeNull();
  });
});

describe('renderGoodsList', () => {
  it('list_max_items 件までは箇条書き。価格・販売方法が分からなければ書かない', () => {
    expect(
      renderGoodsList(['缶バッジ', 'サイダー'], [goods('缶バッジ', '605円(税込)', 'store_and_online')], CONFIG)
    ).toBe(['### グッズ一覧', '', '- 缶バッジ 605円(税込)（店舗・オンライン）', '- サイダー'].join('\n'));
  });

  it('それより多ければ表にし、セルの | は全角にする', () => {
    const text = renderGoodsList(
      ['A|B', 'C', 'D', 'E'],
      [goods('A|B', '100円', 'store'), goods('E', null, 'store_only')],
      CONFIG
    );

    expect(text.split('\n')).toEqual([
      '### グッズ一覧',
      '',
      '| 品名 | 価格 | 販売 |',
      '|------|------|------|',
      '| A｜B | 100円 | 店舗 |',
      '| C |  |  |',
      '| D |  |  |',
      '| E |  | 店舗限定 |',
    ]);
  });

  it('価格も販売方法も 1 件も読めなければ、件数が多くても箇条書きにする (画像にしか無いサイト。空の列の表にしない)', () => {
    const text = renderGoodsList(['A', 'B', 'C', 'D'], null, CONFIG);

    expect(text.split('\n')).toEqual(['### グッズ一覧', '', '- A', '- B', '- C', '- D']);
  });

  it('1 件も値の無い列は表から落とす', () => {
    const text = renderGoodsList(['A', 'B', 'C', 'D'], [goods('A', '100円', null), goods('C', '200円', null)], CONFIG);

    expect(text.split('\n')).toEqual([
      '### グッズ一覧',
      '',
      '| 品名 | 価格 |',
      '|------|------|',
      '| A | 100円 |',
      '| B |  |',
      '| C | 200円 |',
      '| D |  |',
    ]);
  });

  it('オンライン限定のグッズがあれば、品名は並べずに 1 文だけ書く', () => {
    const text = renderGoodsList(
      ['缶バッジ'],
      [goods('缶バッジ', null, 'store'), goods('コンプリートセット', '7,260円(税込)', 'online_only')],
      CONFIG
    );

    expect(text).toBe(['### グッズ一覧', '', '- 缶バッジ（店舗）', '', 'このほか、オンライン限定のグッズも販売される。'].join('\n'));
    expect(text).not.toContain('コンプリートセット');
  });

  it('品名の { } < > は MDX の式・JSX として評価されないよう文字参照にする', () => {
    expect(renderGoodsList(['{alert(1)}<script>'], [], CONFIG)).toContain('- &#123;alert(1)&#125;&#60;script&#62;');
  });

  it('グッズ名もオンライン限定も無ければ空', () => {
    expect(renderGoodsList(null, null, CONFIG)).toBe('');
  });
});

describe('renderGoodsList (品目ごとの画像があるとき、2026-10-13)', () => {
  const IMG = (n: number) => `<ArticleImage src="https://images.example.com/${n}.webp" alt="g${n}" width="800" height="800" />`;

  it('品目ごとに見出し (品名・価格)・販売方法・画像を並べる。画像の無い品目も同じ形にする', () => {
    const text = renderGoodsList(
      ['缶バッジ（全7種）', 'ステッカー'],
      [goods('缶バッジ（全7種）', '605円(税込)', 'store_and_online'), goods('ステッカー', null, null)],
      CONFIG,
      [`${IMG(1)}\n\n${IMG(2)}`, '']
    );

    expect(text.split('\n')).toEqual([
      '### 缶バッジ（全7種） 605円(税込)',
      '',
      '販売：店舗・オンライン',
      '',
      IMG(1),
      '',
      IMG(2),
      '',
      '### ステッカー',
    ]);
  });

  it('照合できなかった画像は品目の後ろ (節の末尾) に「その他参考画像」の見出しを付けて並べ、オンライン限定の 1 文はその後に書く', () => {
    const text = renderGoodsList(
      ['缶バッジ'],
      [goods('缶バッジ', null, 'store'), goods('Tシャツ', null, 'online_only')],
      CONFIG,
      [IMG(1)],
      IMG(9)
    );

    expect(text.split('\n')).toEqual([
      '### 缶バッジ',
      '',
      '販売：店舗',
      '',
      IMG(1),
      '',
      '### その他参考画像',
      '',
      IMG(9),
      '',
      CONFIG.online_only_note,
    ]);
  });

  it('終わったイベントは、オンライン限定の 1 文に online_only_note_ended を使う', () => {
    const details = [goods('缶バッジ', null, 'store'), goods('Tシャツ', null, 'online_only')];
    const ended = renderGoodsList(['缶バッジ'], details, CONFIG, [], '', true).split('\n');
    expect(ended.at(-1)).toBe(CONFIG.online_only_note_ended);
    expect(ended).not.toContain(CONFIG.online_only_note);
    expect(renderGoodsList(['缶バッジ'], details, CONFIG).split('\n').at(-1)).toBe(CONFIG.online_only_note);
  });

  it('品目ごとの画像が 1 枚も無ければ、これまでどおりの箇条書き・表 (後ろの画像は使わない)', () => {
    expect(renderGoodsList(['缶バッジ'], [], CONFIG, [''], IMG(9))).toBe(['### グッズ一覧', '', '- 缶バッジ'].join('\n'));
  });
});

describe('insertIntoGoodsSection', () => {
  const ARTICLE = [
    '## カフェのメニュー',
    '',
    'メニュー',
    '',
    '## カフェのグッズ',
    '',
    '導入文',
    '',
    '![グッズ1](https://example.com/1.jpg)',
    '',
    '## まとめ',
    '',
    '表',
  ].join('\n');

  it('グッズの節の末尾 (次の ## の前) に差し込む', () => {
    expect(insertIntoGoodsSection(ARTICLE, '### グッズ一覧\n\n- 缶バッジ')).toBe(
      ARTICLE.replace('![グッズ1](https://example.com/1.jpg)\n\n## まとめ', '![グッズ1](https://example.com/1.jpg)\n\n### グッズ一覧\n\n- 缶バッジ\n\n## まとめ')
    );
  });

  it('グッズの節が記事の最後なら末尾に足す', () => {
    expect(insertIntoGoodsSection('## カフェのグッズ\n\n導入文\n', '- 缶バッジ')).toBe('## カフェのグッズ\n\n導入文\n\n- 缶バッジ\n');
  });

  it('グッズの節が無い、または差し込むものが無ければそのまま', () => {
    expect(insertIntoGoodsSection('## まとめ\n', '- 缶バッジ')).toBe('## まとめ\n');
    expect(insertIntoGoodsSection(ARTICLE, '')).toBe(ARTICLE);
  });
});

describe('hasGoodsSection', () => {
  it('## …グッズ の見出しがあるか', () => {
    expect(hasGoodsSection('## {{見出し主語}}のグッズ\n')).toBe(true);
    expect(hasGoodsSection('## グッズ・ノベルティ情報\n')).toBe(false);
  });
});

describe('loadGoodsListConfig', () => {
  it('04-goods.yaml の goods_list を読み、無ければ同期を促して止まる', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goods-list-'));
    fs.writeFileSync(path.join(dir, '04-goods.yaml'), 'section:\n  id: goods\n');

    expect(() => loadGoodsListConfig(dir)).toThrow(/sync:templates/);
  });

  it('online_only_note_ended が無ければ、名前を挙げて同期を促す', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goods-list-'));
    const { online_only_note_ended: _omit, ...rest } = CONFIG;
    fs.writeFileSync(path.join(dir, '04-goods.yaml'), JSON.stringify({ goods_list: rest }));

    expect(() => loadGoodsListConfig(dir)).toThrow(/online_only_note_ended[\s\S]*sync:templates/);
  });
});
