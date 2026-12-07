/**
 * Configuration Types Module
 *
 * Purpose:
 *   - Define TypeScript interfaces for YAML configuration files
 *   - Ensure type safety across slug generation logic
 *   - Support MVP Phase 0.1 URL structure
 *
 * @module lib/config/types
 * @see {@link /notes/archive/super-mvp-scope.md} for specification
 */

/**
 * Title Entry with detailed metadata (v2.0+)
 *
 * @since v2.0.0
 * @example
 * ```yaml
 * "進撃の巨人":
 *   slug: attack-on-titan
 *   english_title: "Attack on Titan"
 *   aliases:
 *     - "進撃"
 * ```
 */
export interface TitleEntry {
  /** URL-friendly slug (required) */
  slug: string;
  /** Official English title for i18n/Phase2 */
  english_title?: string;
  /** Alternative spellings, abbreviations, variants */
  aliases?: string[];
  /**
   * Short title for SEO title generation
   * @since v2.4.0
   * @description Used when original title is 10+ characters to keep SEO title concise
   * @example "あの花" for "あの日見た花の名前を僕達はまだ知らない。"
   */
  short_title?: string;
  /**
   * IDs of the source records this entry was imported from (the import script in the private repo writes them).
   * The ai-writer does not read them; they only keep the import idempotent.
   */
  source_ids?: string[];
}

/**
 * Title Romaji Mapping Configuration (v2.0)
 *
 * Supports both:
 * - Simple string mapping (backward compatible): "作品名": "slug"
 * - Detailed TitleEntry object: { slug, english_title?, aliases? }
 *
 * Source: /revolution-templates/ai-writer/config/title-romaji-mapping.yaml
 *
 * @example
 * ```yaml
 * titles:
 *   "真・侍伝 YAIBA": yaiba                    # Simple (v1.0)
 *   "進撃の巨人":                              # TitleEntry (v2.0)
 *     slug: attack-on-titan
 *     english_title: "Attack on Titan"
 *     aliases:
 *       - "進撃"
 * ```
 */
export interface TitleRomajiMapping {
  titles: {
    [japaneseTitle: string]: string | TitleEntry; // romaji slug or TitleEntry
  };
}

/**
 * Brand Slugs Configuration
 *
 * Maps store/brand names to slugs (the brand part of venue slugs and the
 * representative venue; not used as a URL level)
 * Source: /revolution-templates/ai-writer/config/brand-slugs.yaml
 *
 * @example
 * ```yaml
 * brand_slugs:
 *   アベイル: avail
 *   しまむら: shimamura
 * ```
 */
export interface BrandSlugsConfig {
  brand_slugs: {
    [brandName: string]: string; // brand slug
  };
  /**
   * 公式サイトのホスト名 → そのサイトを運営するブランド名 (brand_slugs のキー)。
   * このホストの企画ページに載る会場は、別のブランド名で始まらない限りこのブランドの店舗として扱い、
   * 会場名にブランド名を補う (lib/utils/site-brand.ts)。無ければ補わない
   */
  brand_hosts?: {
    [host: string]: string;
  };
}

/**
 * Event Type Slugs Configuration
 *
 * Maps event type names (with synonyms) to canonical slugs
 * Source: /revolution-templates/ai-writer/config/event-type-slugs.yaml
 *
 * @example
 * ```yaml
 * event_types:
 *   コラボカフェ: collabo-cafe
 *   カフェコラボ: collabo-cafe  # Synonym
 *   ポップアップストア: pop-up-store
 * ```
 */
export interface EventTypeSlugsConfig {
  event_types: {
    [eventTypeName: string]: string; // event type slug
  };
  /**
   * 見出しに出すときの短縮表記 (slug → 表記)。
   *
   * ★ S1-d Phase 3 で追加。代表会場名が決まらない多ブランド開催では
   *   `## {作品名} {種別} in {都市}` の形になり、そこに入れる種別。
   *   「コラボカフェ」ではなく「カフェ」のように短く言い切る。
   *
   * ★ **`event_types` の逆引きでは代用できない。** あちらは多対一
   *   (`コラボカフェ` / `期間限定カフェ` / … → `collabo-cafe`) なので、
   *   slug から一意の表記を復元できない。
   *
   * ★ optional。未定義の slug は呼び出し側が抽出結果の種別名へフォールバックする
   *   (**「カフェ」を既定値にしてはならない** — 席のない企画をカフェと呼ぶことになる)。
   */
  heading_labels?: {
    [eventTypeSlug: string]: string;
  };
}

/**
 * Prefecture Configuration
 *
 * Maps prefecture names (with variants) to slugs
 * Source: /revolution-templates/ai-writer/config/jp-prefecture.yaml
 *
 * @example
 * ```yaml
 * prefectures:
 *   東京都: tokyo
 *   東京: tokyo
 *   都: tokyo  # Abbreviation
 * ```
 */
export interface PrefectureConfig {
  prefectures: {
    [prefectureName: string]: string; // prefecture slug
  };
  regions?: {
    [regionName: string]: {
      slug: string;
      prefectures: string[];
    };
  };
  major_cities?: {
    [cityName: string]: string; // city slug
  };
}

/**
 * Taxonomy Configuration
 *
 * Defines URL axes and category/tag generation rules
 * Source: /revolution-templates/ai-writer/config/taxonomy.yaml
 *
 * @see URL設計 v1.1 (/notes/url-design-v1.1.md)
 *
 * @example
 * ```yaml
 * axes:
 *   titles:
 *     description: "作品別にイベントを分類する軸"
 *     phase: "mvp"
 *     slug_resolution:
 *       primary: "title-romaji-mapping.yaml"
 *       fallback: "ai_transliteration"
 * ```
 */
export interface TaxonomyConfig {
  version: string;
  description: string;

  /**
   * URL軸（Axes）定義
   * MVP: titles, eventType
   * Phase1: areas
   */
  axes: {
    titles: TaxonomyAxis;
    eventType: TaxonomyAxis;
    areas: TaxonomyAxis;
  };

  /**
   * カテゴリ生成ルール
   * MdxFrontmatter.categories[] の生成に使用
   */
  category_rules: {
    description: string;
    generation_order: CategoryGenerationRule[];
    constraints: {
      min_count: number;
      max_count: number;
      validation: string;
    };
  };

  /**
   * タグ生成ルール（将来拡張用）
   * MdxFrontmatter.tags[] の生成に使用
   */
  tag_rules: {
    description: string;
    enabled: boolean;
    auto_generation?: TagAutoGenerationRule[];
    constraints: {
      max_count: number;
      validation: string;
    };
  };

  /**
   * フロントマター出力スキーマ
   */
  frontmatter_schema: {
    description: string;
    axis_fields: Record<string, FrontmatterFieldSchema>;
    taxonomy_fields: Record<string, FrontmatterFieldSchema>;
  };

  /**
   * 関連設定ファイル一覧
   */
  related_configs: Array<{
    file: string;
    purpose: string;
  }>;
}

/**
 * Taxonomy Axis Definition
 */
export interface TaxonomyAxis {
  description: string;
  phase: 'mvp' | 'phase1' | 'phase2';
  url_patterns: string[];
  source_fields: {
    name: string;
    slug: string;
  };
  slug_resolution: {
    primary: string;
    fallback: 'ai_transliteration' | 'error';
  };
  notes?: string[];
}

/**
 * Category Generation Rule
 */
export interface CategoryGenerationRule {
  source: string;
  priority: number;
  required: boolean;
  description: string;
  example: string;
  max_items?: number;
  notes?: string[];
}

/**
 * Tag Auto Generation Rule (将来拡張用)
 */
export interface TagAutoGenerationRule {
  source: string;
  mapping?: Record<string, string>;
  description?: string;
  example?: string;
  condition?: string;
}

/**
 * Frontmatter Field Schema
 */
export interface FrontmatterFieldSchema {
  type: 'string' | 'array';
  required: boolean;
  description: string;
  example: string | string[];
  resolution?: string;
  min_items?: number;
  max_items?: number;
}

/**
 * Configuration file paths
 *
 * These paths point to the private repository containing YAML configs
 * Note: Absolute paths are used to access files outside the main repository
 */
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

// ES Module で __dirname を取得
const __filename = fileURLToPath(import.meta.url);
const configDir = dirname(__filename);

// プロジェクトルートからの相対パスで設定ファイルを参照
// 同期スクリプトで revolution-templates から apps/ai-writer/templates/config にコピーされる
const CONFIG_DIR = resolve(configDir, '../../templates/config');

export const CONFIG_PATHS = {
  TITLE_ROMAJI: resolve(CONFIG_DIR, 'title-romaji-mapping.yaml'),
  BRAND_SLUGS: resolve(CONFIG_DIR, 'brand-slugs.yaml'),
  EVENT_TYPE_SLUGS: resolve(CONFIG_DIR, 'event-type-slugs.yaml'),
  JP_PREFECTURE: resolve(CONFIG_DIR, 'jp-prefecture.yaml'),
  TAXONOMY: resolve(CONFIG_DIR, 'taxonomy.yaml'),
} as const;

/**
 * Generated part of the title dictionary (optional). Read by `loadGeneratedTitleMapping`;
 * `loadYamlConfig('TITLE_ROMAJI')` returns the hand-written file only.
 */
export const TITLE_ROMAJI_GENERATED_PATH = resolve(CONFIG_DIR, 'title-romaji-mapping.generated.yaml');

/** Venue master (required by the draft of unknown venues, `lib/masters-draft/`). Same file the ingest seeds `venues` from */
export const VENUE_MASTER_PATH = resolve(CONFIG_DIR, 'venue-master.yaml');

/** Writing scope of scheduled runs (required). Read by `loadWritingScope` (`lib/scheduled/writing-scope.ts`) */
export const WRITING_SCOPE_PATH = resolve(CONFIG_DIR, 'writing-scope.yaml');

/** How the run costs are reported (required). Read by `loadCostAlerts` (`lib/ai/cost/cost-alerts.ts`) */
export const COST_ALERTS_PATH = resolve(CONFIG_DIR, 'cost-alerts.yaml');

/** Archive sources (optional). Read by `loadArchiveSources` (`lib/archive-source/config.ts`) */
export const ARCHIVE_SOURCES_PATH = resolve(CONFIG_DIR, 'archive-sources.yaml');

/** Character names of each work (optional). Read by `loadCharacterMaster` (`lib/services/character-master.ts`) */
export const CHARACTER_MASTER_PATH = resolve(CONFIG_DIR, 'character-master.yaml');

/**
 * Configuration key type for type-safe config loading
 */
export type ConfigKey = keyof typeof CONFIG_PATHS;

/**
 * Mapping from config key to expected config type
 */
export interface ConfigTypeMap {
  TITLE_ROMAJI: TitleRomajiMapping;
  BRAND_SLUGS: BrandSlugsConfig;
  EVENT_TYPE_SLUGS: EventTypeSlugsConfig;
  JP_PREFECTURE: PrefectureConfig;
  TAXONOMY: TaxonomyConfig;
}
