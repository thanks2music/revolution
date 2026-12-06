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
import { characterNameKey } from './character-master';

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

/**
 * 辞書にある名前を正しい表記に置き換え、同じ人物の重複を除く。辞書が無い (作品が辞書に無い) 時は何もしない
 *
 * @param names 作品の名前の辞書 (照合用の形 → 正しい表記。`CharacterIndex` の 1 作品分)
 */
export function normalizeCharacterNames<T extends CharacterFields>(
  extraction: T,
  names: ReadonlyMap<string, string> | undefined
): NormalizedCharacters<T> {
  if (!names || names.size === 0) return { extraction, replaced: [] };
  const replaced = new Map<string, string>();
  const canonical = (name: string): string => {
    const to = names.get(characterNameKey(name));
    if (to === undefined || to === name) return name;
    replaced.set(name, to);
    return to;
  };

  let changed = false;
  const キャラクター名 = extraction.キャラクター名 ? uniqueByKey(extraction.キャラクター名.map(canonical)) : extraction.キャラクター名;
  if (キャラクター名?.length !== extraction.キャラクター名?.length) changed = true;
  const メニュー詳細リスト = extraction.メニュー詳細リスト && extraction.メニュー詳細リスト.map((item): ExtractionMenuItem => {
    const itemNames = splitNames(item.character);
    if (itemNames.length === 0) return item;
    const character = uniqueByKey(itemNames.map(canonical)).join(NAME_SEPARATOR);
    if (character === item.character) return item;
    changed = true;
    return { ...item, character };
  });

  if (!changed && replaced.size === 0) return { extraction, replaced: [] };
  return {
    extraction: { ...extraction, キャラクター名, メニュー詳細リスト },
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
  const canonical = (value: string | null): string | null => {
    const list = splitNames(value);
    if (list.length === 0) return value;
    return uniqueByKey(list.map((name) => names.get(characterNameKey(name)) ?? name)).join(NAME_SEPARATOR);
  };
  return Object.fromEntries(
    (Object.entries(items) as Array<[K, I[]]>).map(([key, list]) => [key, list.map((item) => ({ ...item, character: canonical(item.character) }))])
  ) as Record<K, I[]>;
}

/**
 * HTML の文字だけを取り出す (タグで切れた名前・`&nbsp;` などの実体参照も、ページに書かれたとおりに照らせるように)。
 * ルビの読み (`rt`・`rp`) とスクリプトは除く。タグの無い文字列はそのまま返る
 */
function plainText(html: string): string {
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
  const textKey = texts
    .filter((text): text is string => typeof text === 'string' && text.length > 0)
    .map((text) => characterNameKey(plainText(text)))
    .join('\n');
  return uniqueByKey(
    visionNames.filter((name) => {
      const key = characterNameKey(name);
      return key.length > 0 && !names?.has(key) && !textKey.includes(key);
    })
  );
}
