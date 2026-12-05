/**
 * 手元の templates (同期済みのコピー、`templates/config/`) の、下書きの足し先のファイルを読む (2026-12-06)。
 * 一覧に無い会場の判定と、PR を作らない時 (dry-run・GitHub App の設定が無い) の下書きに使う。
 *
 * 同期済みのコピーは 1 回の実行の間は変わらないので、読んだ物と解析した物を 1 回だけ作って使い回す
 * (自動生成の辞書は 650KB ほどあり、記事ごとに解析すると重い)。
 */
import { existsSync, readFileSync } from 'fs';

import { CONFIG_PATHS, TITLE_ROMAJI_GENERATED_PATH, VENUE_MASTER_PATH } from '../config/types';
import { dictionaryNamesOf, knownVenueAliasesOf, type DraftFiles } from './build-masters-draft';

export interface LocalDraftContext {
  files: DraftFiles;
  /** 会場の一覧の名前と別名の正規化形 */
  knownVenueAliases: Set<string>;
  /** 辞書 (手書きと自動生成) の作品名 */
  dictionaryNames: string[];
}

let cached: LocalDraftContext | null = null;

export function readLocalDraftContext(): LocalDraftContext {
  if (cached) return cached;
  const files: DraftFiles = {
    titles: readFileSync(CONFIG_PATHS.TITLE_ROMAJI, 'utf8'),
    // 自動生成の辞書は無くても動く (loadGeneratedTitleMapping と同じ扱い)
    generatedTitles: existsSync(TITLE_ROMAJI_GENERATED_PATH) ? readFileSync(TITLE_ROMAJI_GENERATED_PATH, 'utf8') : '',
    venues: readFileSync(VENUE_MASTER_PATH, 'utf8'),
    brands: readFileSync(CONFIG_PATHS.BRAND_SLUGS, 'utf8'),
  };
  cached = { files, knownVenueAliases: knownVenueAliasesOf(files), dictionaryNames: dictionaryNamesOf(files) };
  return cached;
}
