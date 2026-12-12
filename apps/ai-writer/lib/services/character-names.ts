/**
 * 抽出結果のキャラクター名を、辞書の正しい表記にそろえる。Vision が読んだ名前のうち、確かめられない物を拾う (Layer 1)。
 *
 * - 名前がある場所は 2 つ: `キャラクター名` と、メニューの品目ごとの `character` (「、」で複数をつなぐことがある)
 * - Vision は画像の文字を読み違える (2026-12-07、人名の 1 字を形の似た別の字にした実例)。Vision が読んだ名前のうち、
 *   辞書にも公式の文章にも無い物を「未確認」として PR 本文と Slack に出し、人が画像と照らして確かめる
 */
import * as cheerio from 'cheerio';

import type { ExtractionMenuItem } from '@revolution/schemas/extraction-response';
import type { ExtractionResult } from '@/lib/services/extraction.service';
import { characterNameKey, type CharacterIndex } from './character-master';

/** 名前の一覧 (`character` の値) の区切り。Vision の名前は「、」でつないで入れる (`merge-vision-into-extraction.ts`) */
const NAME_SEPARATOR = '、';

type CharacterFields = Pick<ExtractionResult, 'キャラクター名' | 'メニュー詳細リスト'>;

function splitNames(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(NAME_SEPARATOR)
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

/** 照合用の形が同じ名前を除く (先に出た物を残す) */
function uniqueByKey(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = characterNameKey(name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 抽出結果にあるキャラクター名のすべて (`キャラクター名` とメニューの `character`)。重複を除く */
export function characterNamesIn(extraction: CharacterFields): string[] {
  return uniqueByKey([
    ...(extraction.キャラクター名 ?? []),
    ...(extraction.メニュー詳細リスト ?? []).flatMap((item) => splitNames(item.character)),
  ]);
}

/** after にあって before に無いキャラクター名 (Vision の段で加わった名前を拾うのに使う) */
export function addedCharacterNames(before: CharacterFields | undefined, after: CharacterFields | undefined): string[] {
  if (!after) return [];
  const existing = new Set((before ? characterNamesIn(before) : []).map(characterNameKey));
  return characterNamesIn(after).filter((name) => !existing.has(characterNameKey(name)));
}

export interface NormalizedCharacters<T extends CharacterFields> {
  extraction: T;
  /** 置き換えた名前 (ログ用。同じ組は 1 つ) */
  replaced: Array<{ from: string; to: string }>;
}

/** 「、」でつないだ名前の一覧を 1 つずつ置き換え、重複を除いてつなぎ直す。名前が無ければ元の値 */
function canonicalList<V extends string | null | undefined>(value: V, canonical: (name: string) => string): V | string {
  const list = splitNames(value);
  return list.length === 0 ? value : uniqueByKey(list.map(canonical)).join(NAME_SEPARATOR);
}

/**
 * 辞書にある名前を正しい表記に置き換え、同じ人物の重複を除く。辞書が無い (作品が辞書に無い) 時は何もしない
 *
 * @param names 作品の名前の辞書 (照合用の形 → 正しい表記。`CharacterIndex` の 1 作品分)
 * @param corrections 辞書に無いが、寄せる先が決まった名前 (`correctNearMissNames` の組)。メニューの品名に同じ表記があれば、それも寄せた先に置き換える
 *   (Vision は品名も同じ画像から読むので、同じ読み違いが品名に残ると、記事に 2 通りの表記が並ぶ)
 */
export function normalizeCharacterNames<T extends CharacterFields>(
  extraction: T,
  names: ReadonlyMap<string, string> | undefined,
  corrections: ReadonlyArray<{ from: string; to: string }> = []
): NormalizedCharacters<T> {
  if (!names || names.size === 0) return { extraction, replaced: [] };
  const replaced = new Map<string, string>();
  // 寄せた名前を辞書の別名として足す (辞書を後に並べるので、同じ形の名前は辞書の表記が勝つ)
  const lookup = new Map([...corrections.map(({ from, to }) => [characterNameKey(from), to] as const), ...names]);
  const canonical = (name: string): string => {
    const to = lookup.get(characterNameKey(name));
    if (to === undefined || to === name) return name;
    replaced.set(name, to);
    return to;
  };
  const menu = extraction.メニュー詳細リスト;
  return {
    extraction: {
      ...extraction,
      キャラクター名: extraction.キャラクター名 && uniqueByKey(extraction.キャラクター名.map(canonical)),
      メニュー詳細リスト:
        menu &&
        menu.map(
          (item): ExtractionMenuItem => ({
            ...item,
            name: corrections.reduce((name, { from, to }) => name.split(from).join(to), item.name),
            character: canonicalList(item.character, canonical),
          })
        ),
    },
    replaced: [...replaced].map(([from, to]) => ({ from, to })),
  };
}

/**
 * 品目ごとのキャラクター名 (「、」区切り) を、辞書の正しい表記にそろえて重複を除く。辞書に無い名前はそのまま。
 * 記事の更新で、公開中の記事の品目にも当てる (公開中の品名を当てる組はキャラクターと価格で合わせるので、
 * 辞書を入れる前に書いた記事の表記と、そろえた後の今回の表記が食い違わないように)
 */
export function normalizeItemCharacters<K extends string, I extends { character: string | null }>(
  items: Record<K, I[]>,
  names: ReadonlyMap<string, string> | undefined
): Record<K, I[]> {
  if (!names || names.size === 0) return items;
  const canonical = (name: string): string => names.get(characterNameKey(name)) ?? name;
  return Object.fromEntries(
    (Object.entries(items) as Array<[K, I[]]>).map(([key, list]) => [key, list.map((item) => ({ ...item, character: canonicalList(item.character, canonical) }))])
  ) as Record<K, I[]>;
}

/** 1 字違いの名前を辞書の名前に寄せる、名前の字数の下限。短い名前は 1 字違いの別人が多い (2 字の兄弟の名前など) */
const NEAR_MISS_MIN_LENGTH = 4;

/** 漢字か。寄せるのは、違う 1 字が両方とも漢字の時だけ (Vision が形の似た字に読むのは漢字。かな・ローマ字の 1 字違いは別の名前のことが多い) */
const KANJI = /^\p{Script=Han}$/u;

/** 字の並び 2 つが、同じ字数で 1 字だけ違い、その字が両方とも漢字か */
function differsByOneKanji(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  let diff = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (diff >= 0) return false;
    diff = i;
  }
  return diff >= 0 && KANJI.test(a[diff]) && KANJI.test(b[diff]);
}

/**
 * 未確認の名前 (`findUnconfirmedNames`) のうち、辞書に同じ字数で 1 字だけ違う名前があり、その人物が 1 人に決まる物を、
 * 辞書の正しい表記に寄せる。Vision は人名の 1 字を形の似た別の字に読む (2026-12-12、1 人が 2 通りの読み違いで載った)。
 * Vision に作品の名前の一覧を渡して読ませる (別の課題) までの、後から当て直す暫定の手当て。
 *
 * 当てるのは未確認の名前 (Vision が読み、辞書にも公式の文章にも無い物) だけ。公式の文章に書かれた名前は、
 * 1 字違いでも別の人物でありうる (親子の名前など) ので寄せない。字数が NEAR_MISS_MIN_LENGTH より少ない名前と、違う字が漢字でない名前 (かな・ローマ字の 1 字違い) も寄せない。
 * 辞書に片方しか無い兄弟・親子のように、画像にだけ書かれた本物の別人を寄せることはありうるので、寄せた組は PR 本文に出して人が確かめる
 *
 * @returns 寄せた組 (元の表記 → 正しい表記)
 */
export function correctNearMissNames(
  unconfirmed: readonly string[],
  names: ReadonlyMap<string, string> | undefined
): Array<{ from: string; to: string }> {
  if (!names || names.size === 0) return [];
  const known = [...names].map(([key, canonical]) => ({ chars: [...key], canonical }));
  return unconfirmed.flatMap((name) => {
    const chars = [...characterNameKey(name)];
    if (chars.length < NEAR_MISS_MIN_LENGTH) return [];
    const targets = new Set(known.filter((entry) => differsByOneKanji(chars, entry.chars)).map((entry) => entry.canonical));
    return targets.size === 1 ? [{ from: name, to: [...targets][0] }] : [];
  });
}

/**
 * 記事の作品の名前の辞書を引く。引けない時は、ログに出す理由を返す
 *
 * @param workSlug 正規の作品 slug (`resolveCanonicalTitleSlug` を通した物)
 */
export function characterNamesForArticle(
  master: CharacterIndex | null,
  workSlug: string,
  extraction: Pick<ExtractionResult, 'works'>
): { names?: ReadonlyMap<string, string>; skipped?: string } {
  if (!master) return {};
  // 複数作品のコラボではそろえない: 引けるのは主作品の辞書だけで、その短い別名が他の作品の人物に当たりうる
  if ((extraction.works?.length ?? 0) > 1) return { skipped: '複数作品のコラボのため、名前の辞書でそろえません' };
  const names = master.get(workSlug);
  return names ? { names } : { skipped: `作品 ${workSlug} は名前の辞書にありません` };
}

/**
 * HTML の文字だけを取り出す (タグで切れた名前・`&nbsp;` などの実体参照も、ページに書かれたとおりに照らせるように)。
 * ルビの読み (`rt`・`rp`) とスクリプトは除く。タグの無い文字列はそのまま返る
 */
function plainText(html: string): string {
  if (!/[<&]/.test(html)) return html;
  const $ = cheerio.load(html);
  $('rt, rp, script, style, noscript').remove();
  return $.root().text();
}

/**
 * Vision が読んだ名前のうち、辞書にも公式の文章にも無い物 (未確認)。Vision が読んだ表記のまま返す
 *
 * @param texts 公式ページの本文・下層ページの本文・RSS の本文など (HTML のままでよい)
 */
export function findUnconfirmedNames(
  visionNames: readonly string[],
  names: ReadonlyMap<string, string> | undefined,
  texts: ReadonlyArray<string | null | undefined>
): string[] {
  // 辞書で確かめられない名前が残った時だけ、文章を読む (HTML の解析は重い)
  const rest = visionNames.filter((name) => {
    const key = characterNameKey(name);
    return key.length > 0 && !names?.has(key);
  });
  if (rest.length === 0) return [];
  const textKey = texts
    .filter((text): text is string => typeof text === 'string' && text.length > 0)
    .map((text) => characterNameKey(plainText(text)))
    .join('\n');
  return uniqueByKey(rest.filter((name) => !textKey.includes(characterNameKey(name))));
}
