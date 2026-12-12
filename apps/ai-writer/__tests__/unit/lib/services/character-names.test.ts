/**
 * キャラクター名をそろえる処理と、未確認の名前を拾う処理 (Layer 1、純粋関数)。人物名は架空の物
 */
import { describe, expect, it } from '@jest/globals';

import { characterNameKey } from '@/lib/services/character-master';
import {
  addedCharacterNames,
  characterNamesForArticle,
  characterNamesIn,
  correctNearMissNames,
  findUnconfirmedNames,
  normalizeCharacterNames,
  normalizeItemCharacters,
} from '@/lib/services/character-names';
import type { ExtractionMenuItem } from '@revolution/schemas/extraction-response';

const item = (name: string, character: string | null): ExtractionMenuItem => ({
  name,
  character,
  price: null,
  imageUrl: null,
  copyright: null,
});

/** 作品 1 つ分の辞書 (照合用の形 → 正しい表記) */
const names = new Map(
  [
    ['山田太郎', '山田太郎'],
    ['太郎', '山田太郎'],
    ['Taro Yamada', '山田太郎'],
    ['鈴木花子', '鈴木花子'],
    ['花子', '鈴木花子'],
  ].map(([alias, canonical]) => [characterNameKey(alias), canonical]),
);

describe('characterNamesIn / addedCharacterNames', () => {
  it('キャラクター名とメニューの character (「、」区切り) を、重複を除いて集める', () => {
    expect(
      characterNamesIn({
        キャラクター名: ['山田太郎', '鈴木 花子'],
        メニュー詳細リスト: [item('品A', '山田太郎、人物X'), item('品B', null), item('品C', '鈴木・花子')],
      }),
    ).toEqual(['山田太郎', '鈴木 花子', '人物X']);
  });

  it('後で加わった名前だけを返す (表記の揺れは同じ名前とみなす)', () => {
    const before = { キャラクター名: ['山田太郎'], メニュー詳細リスト: [item('品A', null)] };
    const after = { キャラクター名: ['山田 太郎', '人物X'], メニュー詳細リスト: [item('品A', '人物Y')] };
    expect(addedCharacterNames(before, after)).toEqual(['人物X', '人物Y']);
    expect(addedCharacterNames(undefined, after)).toEqual(['山田 太郎', '人物X', '人物Y']);
    expect(addedCharacterNames(before, undefined)).toEqual([]);
  });
});

describe('normalizeCharacterNames', () => {
  it('短い名前・全名・ローマ字を正しい表記 1 つにそろえる', () => {
    const { extraction, replaced } = normalizeCharacterNames(
      { キャラクター名: ['太郎', '山田太郎', 'Taro Yamada', '花子', '人物X'], メニュー詳細リスト: null },
      names,
    );
    expect(extraction.キャラクター名).toEqual(['山田太郎', '鈴木花子', '人物X']);
    expect(replaced).toEqual([
      { from: '太郎', to: '山田太郎' },
      { from: 'Taro Yamada', to: '山田太郎' },
      { from: '花子', to: '鈴木花子' },
    ]);
  });

  it('メニューの character は「、」で区切ってから置き換え、重複を除いてつなぎ直す', () => {
    const { extraction } = normalizeCharacterNames(
      { キャラクター名: null, メニュー詳細リスト: [item('品A', '太郎、山田太郎、人物X'), item('品B', null), item('品C', '花子')] },
      names,
    );
    expect(extraction.メニュー詳細リスト!.map((menu) => menu.character)).toEqual(['山田太郎、人物X', null, '鈴木花子']);
  });

  it('辞書が無い・何も変わらない時は、同じ物を返す', () => {
    const input = { キャラクター名: ['太郎'], メニュー詳細リスト: [item('品A', '太郎')] };
    expect(normalizeCharacterNames(input, undefined).extraction).toBe(input);
    const already = { キャラクター名: ['山田太郎'], メニュー詳細リスト: [item('品A', '人物X')] };
    expect(normalizeCharacterNames(already, names)).toEqual({ extraction: already, replaced: [] });
  });
});

describe('normalizeCharacterNames (null の一覧)', () => {
  it('メニューの詳細リストが null なら null のまま残す', () => {
    const { extraction } = normalizeCharacterNames({ キャラクター名: ['太郎'], メニュー詳細リスト: null }, names);
    expect(extraction.キャラクター名).toEqual(['山田太郎']);
    expect(extraction.メニュー詳細リスト).toBeNull();
  });
});

describe('characterNamesForArticle', () => {
  const master = new Map([['work-a', names]]);
  const work = (title: string) => ({ title, is_primary: false }) as never;

  it('作品の辞書を引く', () => {
    expect(characterNamesForArticle(master, 'work-a', {})).toEqual({ names });
  });

  it('辞書に無い作品は理由を返す', () => {
    expect(characterNamesForArticle(master, 'work-z', {})).toEqual({ skipped: '作品 work-z は名前の辞書にありません' });
  });

  it('複数作品のコラボではそろえない', () => {
    const result = characterNamesForArticle(master, 'work-a', { works: [work('作品A'), work('作品B')] });
    expect(result.names).toBeUndefined();
    expect(result.skipped).toContain('複数作品');
  });

  it('辞書のファイルが無ければ何も返さない', () => {
    expect(characterNamesForArticle(null, 'work-a', {})).toEqual({});
  });
});

describe('normalizeItemCharacters', () => {
  const published = {
    menu: [
      { name: 'ドリンクA', character: '太郎、Taro Yamada、人物Z', price: '900円' },
      { name: 'ドリンクB', character: null, price: '900円' },
    ],
    goods: [{ name: 'グッズA', character: '花子', price: null }],
    novelty: [],
  };

  it('公開中の記事の品目のキャラクター名も正しい表記にそろえ、重複を除く (辞書に無い名前はそのまま)', () => {
    expect(normalizeItemCharacters(published, names)).toEqual({
      menu: [
        { name: 'ドリンクA', character: '山田太郎、人物Z', price: '900円' },
        { name: 'ドリンクB', character: null, price: '900円' },
      ],
      goods: [{ name: 'グッズA', character: '鈴木花子', price: null }],
      novelty: [],
    });
  });

  it('辞書が無ければ同じ物を返す', () => {
    expect(normalizeItemCharacters(published, undefined)).toBe(published);
  });
});

describe('findUnconfirmedNames', () => {
  it('辞書にも文章にも無い名前だけを返す (文章は HTML のままでよく、表記の揺れを無視する)', () => {
    const texts = ['<p>ゲストは<strong>人物 Y</strong>です</p>', undefined, null, ''];
    expect(findUnconfirmedNames(['太郎', '人物X', '人物・Y', '人物Z'], names, texts)).toEqual(['人物X', '人物Z']);
  });

  it('HTML はタグと実体参照を外し、ルビの読みを除いてから照らす', () => {
    const html = '<p>人物&nbsp;Q と <ruby>人物<rt>じんぶつ</rt>R</ruby>、<span>人物</span>S</p><script>人物T</script>';
    expect(findUnconfirmedNames(['人物Q', '人物R', '人物S', '人物T'], undefined, [html])).toEqual(['人物T']);
  });

  it('辞書が無い作品は、文章だけで確かめる', () => {
    expect(findUnconfirmedNames(['太郎', '人物Y'], undefined, ['人物Yが登場'])).toEqual(['太郎']);
  });
});

describe('correctNearMissNames', () => {
  /** 4 字以上の名前を含む辞書 (人物名は架空の物) */
  const dict = new Map(
    [
      ['山田太郎', '山田太郎'],
      ['太郎', '山田太郎'],
      ['川村一郎', '川村一郎'],
      ['川村二郎', '川村二郎'],
      ['東花', '東花'],
      ['Hana', '東花'],
      ['はなこさん', '東花'],
      ['小林ゆか', '小林ゆか'],
    ].map(([alias, canonical]) => [characterNameKey(alias), canonical]),
  );

  it('同じ字数で 1 字だけ違う名前が辞書に 1 人だけあれば、その人物に寄せる', () => {
    expect(correctNearMissNames(['山川太郎', '山田太朗'], dict)).toEqual([
      { from: '山川太郎', to: '山田太郎' },
      { from: '山田太朗', to: '山田太郎' },
    ]);
  });

  it('寄せる先が 2 人に当たる・2 字以上違う・字数が違う名前は寄せない', () => {
    // 川村三郎 は 川村一郎 と 川村二郎 の両方と 1 字違い
    expect(correctNearMissNames(['川村三郎', '山川次郎', '山田太郎丸'], dict)).toEqual([]);
  });

  it('字数が 4 字より少ない名前は寄せない (短い名前は 1 字違いの別人が多い)', () => {
    expect(correctNearMissNames(['西花', '太朗'], dict)).toEqual([]);
  });

  it('違う 1 字が漢字でない名前 (ローマ字・かなの 1 字違い) は寄せない (別の名前のことが多い)', () => {
    expect(correctNearMissNames(['Hina', 'HANA2', 'はなこさま', '小林ゆめ'], dict)).toEqual([]);
  });

  it('辞書が無い作品では何もしない', () => {
    expect(correctNearMissNames(['山川太郎'], undefined)).toEqual([]);
  });

  it('寄せた組を normalizeCharacterNames に渡すと、元の名前が正しい表記に置き換わり、重複が除かれる', () => {
    const corrections = correctNearMissNames(['山川太郎'], dict);
    const { extraction, replaced } = normalizeCharacterNames(
      { キャラクター名: ['山田太郎', '山川太郎'], メニュー詳細リスト: [item('山川太郎の品A', '山川太郎、東花')] },
      dict,
      corrections,
    );
    expect(extraction.キャラクター名).toEqual(['山田太郎']);
    expect(extraction.メニュー詳細リスト?.[0]).toMatchObject({ name: '山田太郎の品A', character: '山田太郎、東花' });
    expect(replaced).toEqual([{ from: '山川太郎', to: '山田太郎' }]);
  });
});
