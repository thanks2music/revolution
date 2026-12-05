/**
 * 手元の templates (同期済みのコピー、`templates/config/`) の、下書きの足し先のファイルを読む (2026-12-06)。
 * 一覧に無い会場の判定と、PR を作らない時 (dry-run・GitHub App の設定が無い) の下書きに使う。
 */
import { existsSync, readFileSync } from 'fs';

import { CONFIG_PATHS, TITLE_ROMAJI_GENERATED_PATH, VENUE_MASTER_PATH } from '../config/types';
import type { DraftFiles } from './build-masters-draft';

export function readLocalDraftFiles(): DraftFiles {
  return {
    titles: readFileSync(CONFIG_PATHS.TITLE_ROMAJI, 'utf8'),
    // 自動生成の辞書は無くても動く (loadGeneratedTitleMapping と同じ扱い)
    generatedTitles: existsSync(TITLE_ROMAJI_GENERATED_PATH) ? readFileSync(TITLE_ROMAJI_GENERATED_PATH, 'utf8') : '',
    venues: readFileSync(VENUE_MASTER_PATH, 'utf8'),
    brands: readFileSync(CONFIG_PATHS.BRAND_SLUGS, 'utf8'),
  };
}
