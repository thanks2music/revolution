/**
 * キャラクター名の辞書 (Templates の `config/character-master.yaml`) を読む (Layer 2、ファイルの読み込み)。
 *
 * 作品ごとに、記事に書く正しい表記と、その別名 (短い名前・ローマ字など) を持つ。抽出や Vision が同じ人物を
 * 短い名前・全名・ローマ字のように書き分けても、記事には正しい表記 1 つで載せるために使う
 * (`normalizeCharacterNames`)。複数作品のコラボではそろえない (主作品の短い別名が、他の作品の人物の名前に当たりうるため)。辞書の中身 (どの作品の誰をどう書くか) はビジネスの知識なので、private の Templates に置く。
 *
 * ファイルは任意。無ければ名前をそろえない (Templates の検証 `validate:templates` は、あれば形と重なりを確かめる)。
 * 形が違う・別名が 2 人に当たる時は例外を投げる。
 */
import { existsSync, readFileSync } from 'fs';

import yaml from 'js-yaml';
import { z } from 'zod';

import { TITLE_SLUG_REGEX } from '@revolution/schemas/title';
import { CHARACTER_MASTER_PATH } from '@/lib/config/types';
import { characterKey } from './vision-api/merge-vision-into-extraction';

/** `config/` の中のファイル名 (Templates の検証が使う) */
export const CHARACTER_MASTER_FILE = 'character-master.yaml';

const NonEmpty = z.string().min(1);

// 中身が空の辞書 (`works:` だけ = YAML の null) は、空として読む
export const CharacterMasterSchema = z.object({
  works: z
    .array(
      z.object({
        /** この登場人物の一覧を使う作品の slug (title-romaji-mapping の slug。続編など同じ人物の作品をまとめる) */
        slugs: z.array(z.string().regex(TITLE_SLUG_REGEX, 'must be a title slug')).min(1),
        characters: z.array(z.object({ name: NonEmpty, aliases: z.array(NonEmpty).optional() })).min(1),
      })
    )
    .nullable()
    .transform((value) => value ?? []),
});

export type CharacterMaster = z.infer<typeof CharacterMasterSchema>;

/** 作品の slug → (名前の照合用の形 → 正しい表記) */
export type CharacterIndex = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** 名前の照合用の形。空白・中黒・全角半角の揺れと、ローマ字の大文字・小文字を無視する */
export function characterNameKey(name: string): string {
  return characterKey(name).toLowerCase();
}

/**
 * 辞書を作品の slug から引ける形にする。1 つの slug が 2 つの作品に載る時と、同じ作品の中で 1 つの名前
 * (正しい表記か別名) が 2 人に当たる時は止める (どちらの人物に直すか決められないため)
 */
export function indexCharacterMaster(master: CharacterMaster): CharacterIndex {
  const index = new Map<string, Map<string, string>>();
  master.works.forEach((work, i) => {
    const names = new Map<string, string>();
    for (const character of work.characters) {
      for (const name of [character.name, ...(character.aliases ?? [])]) {
        const key = characterNameKey(name);
        const other = names.get(key);
        if (other !== undefined && other !== character.name) {
          throw new Error(`works[${i}] の "${name}" が ${other} と ${character.name} の 2 人に当たります`);
        }
        names.set(key, character.name);
      }
    }
    for (const slug of work.slugs) {
      if (index.has(slug)) throw new Error(`slug "${slug}" が 2 つの作品 (works) に載っています`);
      index.set(slug, names);
    }
  });
  return index;
}

/** YAML の文字列を読み、引ける形にする。形が違えば止める */
export function parseCharacterMaster(yamlText: string): CharacterIndex {
  // 空のファイル・コメントだけのファイルは yaml.load が undefined を返す。中身が空の辞書として読む
  const result = CharacterMasterSchema.safeParse(yaml.load(yamlText) ?? { works: null });
  if (!result.success) {
    throw new Error(result.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join(' / '));
  }
  return indexCharacterMaster(result.data);
}

let cached: { path: string; index: CharacterIndex | null } | undefined;

/**
 * 辞書を読む。ファイルが無ければ null (名前をそろえない)。形が違えば止める
 */
export function loadCharacterMaster(path: string = CHARACTER_MASTER_PATH): CharacterIndex | null {
  if (cached?.path === path) return cached.index;
  let index: CharacterIndex | null = null;
  if (existsSync(path)) {
    try {
      index = parseCharacterMaster(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new Error(`${path} を読めません: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  cached = { path, index };
  return index;
}
