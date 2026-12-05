/**
 * Extraction Service
 * 公式サイトHTMLから記事生成に必要な情報を抽出するサービス
 *
 * @description
 * モジュール化テンプレート（2-extraction.yaml）を使用して、
 * 公式サイトから作品名、店舗名、開催期間などの詳細情報を抽出します。
 *
 * 注意: このサービスは extractFromRss() とは異なる目的です。
 * - extractFromRss(): RSS記事テキストから基本情報を抽出
 * - ExtractionService: 公式サイトHTMLから詳細情報を抽出
 */

import {
  ExtractionResponseSchema,
  type ExtractionResponse,
  type MediaType as MediaTypeFromSchema,
  type SourceType as SourceTypeFromSchema,
  type ExtractionReasoning,
  type ExtractionMenuItem,
  GenderEnum,
  GroupKindEnum,
  type Gender,
  type GroupKind,
  type VenueInfo,
} from '@revolution/schemas/extraction-response';

import { YamlTemplateLoaderService } from './yaml-template-loader.service';
import { createAiProvider } from '@/lib/ai/factory/ai-factory';
import type { AiProvider } from '@/lib/ai/providers/ai-provider.interface';
import type { MergedModularTemplate } from '@/lib/types/modular-template';
import { zodToOpenAiSchema } from '@/lib/utils/zod-to-openai-schema';
import { EXTRACTION_THINKING_LEVEL } from '@/lib/config/gemini-models';
import { EXTRACTION_MAX_OUTPUT_TOKENS, truncateForLlm } from '@/lib/utils/compact-html';
import {
  hashForAiCallRecord,
  shouldSuppressInlinePromptDump,
} from '@/lib/ai/observability/ai-call-recorder';
import { getStepContext } from './pipeline-steps';
import { isRecord, toOptionalString } from '@/lib/utils/llm-values';
import { GoodsSalesSchema, type SubpageGoodsItem } from '@revolution/schemas/subpage-extraction-response';
import { PIPELINE_PROMPTS } from './pipeline-prompts';
import { extractJsonObjectCandidates } from '@/lib/utils/json-object-candidates';

/**
 * The official page names no work (作品名). The page is a company's own collaboration
 * (no anime or character) or a company's top page, so trying again gives the same result.
 * The wrappers below keep it as `cause`; find it with `isMissingWorkTitle`.
 */
export class MissingWorkTitleError extends Error {
  constructor() {
    super('Missing required field: 作品名 (or works[].title with is_primary)');
    this.name = 'MissingWorkTitleError';
  }
}

/** Whether the error, or one of its causes, is a `MissingWorkTitleError` */
export function isMissingWorkTitle(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (current instanceof MissingWorkTitleError) return true;
  }
  return false;
}

/**
 * Module-level compile of the OpenAI-strict JSON Schema for extraction responses.
 *
 * `ExtractionResponseSchema` is static — the Zod → JSON Schema conversion + strict-mode
 * keyword stripping only need to run once at import time, so we hoist to module scope to
 * avoid repeating the ~30-field tree walk on every extraction request.
 */
const EXTRACTION_RESPONSE_OPENAI_SCHEMA = zodToOpenAiSchema(
  ExtractionResponseSchema,
  'ExtractionResponse'
);

/**
 * 文字列の配列にする (空文字と `"null"` は除き、空なら null)。lenient の経路では LLM の応答を
 * そのまま受けるため
 */
export function toStringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const list = value.map(toOptionalString).filter((v): v is string => v !== undefined);
  return list.length > 0 ? list : null;
}

/**
 * ノベルティ名を配列にそろえる。2026-10-11 に文字列から配列へ変えたため、文字列が来たら
 * 1 要素の配列にする (区切り文字で分けない。名前に「、」を含むことがあるため)。
 */
export function toNoveltyNames(value: unknown): string[] | null {
  if (typeof value === 'string') {
    const name = toOptionalString(value);
    return name ? [name] : null;
  }
  return toStringList(value);
}

/** 詳細抽出の答えらしい JSON が持つ項目 (どれか 1 つ) */
const EXTRACTION_ANSWER_KEYS = ['works', '作品名', 'store', '店舗名', 'event_data'];

/**
 * 答えの文章から、詳細抽出の JSON を 1 つ選ぶ (答えが JSON だけの時は呼ばれない)。
 *
 * 文章の中の JSON の候補のうち、`ExtractionResponseSchema` を通る物を使い、複数通れば最後の物
 * (Claude が書き直した版) を使う。通る物が無ければ (項目の欠けなどでよくある)、詳細抽出の答えらしい項目
 * (`EXTRACTION_ANSWER_KEYS`) を持つ最後の物を使い、従来の寛容な読み取りへ進む。それらしい物も無ければ失敗にする。
 * 説明文の小さな例や壊れた JSON の内側を答えと取り違え、「作品名が無い」(再試行しない対象外) にしないため
 * (omt #409、2026-11-29 BOSS 決定)。
 */
export function pickExtractionJson(response: string): Record<string, unknown> {
  const candidates = extractJsonObjectCandidates(response);
  if (candidates.length === 0) {
    console.error('[Extraction] JSON not found in response:', response);
    throw new Error('No JSON found in response');
  }

  const valid = candidates.filter((candidate) => ExtractionResponseSchema.safeParse(candidate).success);
  if (valid.length > 0) {
    if (candidates.length > 1) {
      console.warn(
        `[Extraction] ${candidates.length} JSON objects in the response; using the last of ${valid.length} that pass the schema`
      );
    }
    return valid[valid.length - 1];
  }

  const plausible = candidates
    .filter((candidate) => EXTRACTION_ANSWER_KEYS.some((key) => Object.hasOwn(candidate, key)))
    .at(-1);
  if (plausible) return plausible;
  throw new Error(
    `${candidates.length} JSON objects in the response and none looks like a detail extraction answer`
  );
}

/** 会場ごとの案内 (lenient の経路でも読めるように 1 件ずつ拾う。会場名の無い要素と、値が 1 つも無い要素は除く) */
export function toVenueInfo(value: unknown): VenueInfo[] | null {
  if (!Array.isArray(value)) return null;
  const optional = (v: unknown): string | null => toOptionalString(v) ?? null;
  const items: VenueInfo[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const 会場名 = optional(raw.会場名);
    if (!会場名) continue;
    const item = {
      会場名,
      住所: optional(raw.住所),
      営業時間: optional(raw.営業時間),
      支払い方法: optional(raw.支払い方法),
      問い合わせ先: optional(raw.問い合わせ先),
    };
    if (item.住所 || item.営業時間 || item.支払い方法 || item.問い合わせ先) items.push(item);
  }
  return items.length > 0 ? items : null;
}

/**
 * グッズの品目をそろえる (トップページと下層ページの抽出で共通)。name の無い品目は捨て、販売方法は決まった値だけを受け付ける (それ以外は null)
 */
export function toGoodsItems(value: unknown): SubpageGoodsItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: SubpageGoodsItem[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const name = toOptionalString(raw.name);
    if (!name) continue;
    const sales = GoodsSalesSchema.safeParse(toOptionalString(raw.sales));
    items.push({ name, price: toOptionalString(raw.price) ?? null, sales: sales.success ? sales.data : null });
  }
  return items.length > 0 ? items : null;
}

/** HTML のメニューの品目をそろえる。name の無い品目は捨て、無い値 (`"null"` を含む) は null にする。 */
export function toExtractionMenuItems(value: unknown): ExtractionMenuItem[] | null {
  if (!Array.isArray(value)) return null;
  // `"null"` という文字列も値なしにする (02-menu の {{#if price}} を通って「null」と書かれないように)
  const optional = (v: unknown): string | null => toOptionalString(v) ?? null;
  const items: ExtractionMenuItem[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const record = raw;
    const name = optional(record.name);
    if (!name) continue;
    items.push({
      character: optional(record.character),
      name,
      price: optional(record.price),
      imageUrl: optional(record.imageUrl),
      copyright: optional(record.copyright),
    });
  }
  return items.length > 0 ? items : null;
}

/**
 * 抽出リクエスト
 */
export interface ExtractionRequest {
  /** 公式サイトURL */
  primary_official_url: string;
  /** 公式サイトのHTMLコンテンツまたはテキスト */
  page_content: string;
  /**
   * 公式サイトの著作権表記 (`extractCopyrightNotices`、圧縮前の HTML から読む)。`page_content` (本文の主要部分) には
   * 入らないことが多いので、原作者名の根拠として入力データの欄に別に置く (2-extraction.yaml 2.9.6 のルールがこの欄を指す)
   */
  copyright_notices?: string[];
  /**
   * `article-selection` が検出した公式 URL の候補一覧。
   *
   * ⚠️ **プロンプトには渡していない。** 現状の用途は観測ログ (Phase 3.5 F) で
   * 「候補のうちどれを使い、どれを使わなかったか」を残すことだけ。
   *
   * 抽出対象を複数ページへ広げるかは Phase 3.6-4 の判断待ち。トップページに全会場が
   * 載っているなら N ページ取得はコストの無駄になるため、先に 3.6-3 の再実測で
   * 必要性を確かめる。
   */
  official_urls?: string[];
  /**
   * The year given to dates written without one (the event's year for past events; the current year
   * when omitted). Shown to the LLM as the input field 「基準年」, which 2-extraction.yaml refers to
   */
  reference_year?: number;
  /**
   * 観測ログ (`AiCallRecord.context`) へそのまま載せる追加情報。
   *
   * ⚠️ **プロンプトへ混ぜてはならない。** 呼び出し側 (会場の網羅性ゲート) は
   * ここに「試行回数」と「前回の照合結果」を入れるが、それは**抽出の答え合わせ**
   * であって入力ではない。プロンプトへ渡すとゲートが自己成就し、以後この指標は
   * 何も測らなくなる。
   *
   * 本サービスが `source-truth-extractor` を import しないのも同じ理由で、
   * 測る側と測られる側を結合させないため opaque な `Record` で受ける。
   */
  observationContext?: Record<string, unknown>;
}

/**
 * 開催期間（年またぎ対応版 v2.0.0）
 *
 * @description
 * 開始・終了それぞれに年を持つことで、年またぎイベントに正確に対応。
 * 例: 2025年12月19日 〜 2026年4月19日
 */
export interface EventPeriod {
  /** 開始日情報 */
  開始: {
    /** 年（YYYY年形式） */
    年: string;
    /** 日付（N月NN日形式） */
    日付: string;
  };
  /** 終了日情報 */
  終了: {
    /** 年（YYYY年形式、未定の場合はnull） */
    年: string | null;
    /** 日付（N月NN日形式、未定の場合はnull） */
    日付: string | null;
    /** 終了日が未定の場合はtrue */
    未定: boolean;
  };
}

/**
 * メディアタイプ (Zod schema SoT から derive、hand-maintained union との drift を排除)。
 * 追加/削除は `shared/schemas/extraction-response.ts` の `MediaTypeEnum` で行う。
 *
 * 定義値: anime / anime_movie / manga / game / vtuber / youtuber / idol / utaite /
 * voice_actor / vocaloid / character / movie / drama / tokusatsu / other
 */
export type MediaType = MediaTypeFromSchema;

/**
 * 原作タイプ (Zod schema SoT から derive)。追加/削除は
 * `shared/schemas/extraction-response.ts` の `SourceTypeEnum` で行う。
 *
 * 定義値: manga_based / novel_based / picture_book_based / original_with_creator / game_creator_based /
 * illustrator_based / music_creator_based / original_anime / studio_production /
 * game_original / character_brand / vocaloid_character / youtuber / idol / voice_actor /
 * tokusatsu / other
 */
export type SourceType = SourceTypeFromSchema;

/**
 * Token usage statistics from AI provider
 */
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/**
 * 作品エントリ（複数作品コラボ対応）
 * @since v1.2.0 - 複数作品コラボ対応
 * @see 03-02-複数作品対応の実装方針案.md
 */
export interface WorkEntry {
  /** 日本語作品名 */
  title: string;
  /**
   * 英語タイトル (slug 生成用、オプション)。`WorkEntrySchema` (extraction-response.ts) が
   * `.nullable()` で declare するため、safeParse success 後は `null` (undefined ではない) が
   * 流れる可能性があり、interface も `string | null` で受ける。
   */
  title_en?: string | null;
  /** 主作品フラグ（URL slug に使用する作品） */
  is_primary: boolean;
  /**
   * この作品の媒体 (2026-11-30 追加、`WorkEntrySchema` の `media_type`)。寛容な読み取りの経路では
   * LLM の値がそのまま来るので、使う側 (`buildTitleMedia`) が値を確かめる
   */
  media_type?: string | null;
}

/**
 * 店舗エントリ
 * @since v1.2.0 - 複数作品コラボ対応
 */
export interface StoreEntry {
  /** 店舗名 */
  name: string;
  /**
   * 複数店舗・開催エリアに関する生テキスト。YAML SoT (`2-extraction.yaml` の `store.multiple_locations:
   * type: ["string", "null"]`) に整合させた string | null で、旧 boolean フラグ表現は誤りだった。
   */
  multiple_locations: string | null;
}

/**
 * 抽出結果
 * @description
 * v1.2.0 以降、複数作品コラボに対応するため `works[]` と `store` を追加。
 * 後方互換性のため、旧フィールド（`作品名`, `店舗名`）も維持。
 */
export interface ExtractionResult {
  // === 新構造（複数作品コラボ対応 v1.2.0） ===

  /**
   * 作品配列（1〜4件）
   * @since v1.2.0
   * @description is_primary: true が1つ必須。URL slug に使用する作品を示す。
   */
  works?: WorkEntry[];

  /**
   * 店舗情報
   * @since v1.2.0
   */
  store?: StoreEntry;

  /**
   * 複数作品コラボ判定フラグ
   * @since v1.2.0
   * @description works.length > 1 の場合に true
   */
  is_multi_work_collaboration?: boolean;

  // === 後方互換性フィールド ===

  /**
   * 作品名
   * @deprecated v1.2.0 以降は works[].find(w => w.is_primary).title を優先使用
   */
  作品名: string;
  /** メディアタイプ（作品がどのメディア形態で展開されているか） */
  メディアタイプ: MediaType;
  /**
   * LLM が `メディアタイプ` を返さず、既定値 (`anime`) で補った時に true (寛容な読み取りの経路)。
   * 補った値は事実ではないので、作品の媒体 (`event_data.title_media`) には使わない (2026-11-30)
   */
  メディアタイプ補完?: boolean;
  /** 原作タイプ（原作者の有無を判断するための分類） */
  原作タイプ: SourceType;
  /** 原作者有無（個人クリエイターが存在するか） */
  原作者有無: boolean;
  /**
   * 原作者名（「○○先生」または「○○さん」形式、不要な場合はnull）
   * @since v1.4.0 複数原作者対応: `string | string[]` に拡張
   * @example
   * // 単一原作者
   * 原作者名: '尾田栄一郎先生'
   *
   * // 複数原作者（v1.4.0以降）
   * 原作者名: ['CLAMP先生', '新條まゆ先生']
   *
   * // 原作者なし
   * 原作者名: null
   *
   * 注: Zod SoT (`ExtractionResponseSchema`) は `z.array(z.string()).nullable()` (単独 string
   * 不可) を要求するため、OpenAI strict-mode success path では常に array or null。
   * `string` (単独) の分岐は Anthropic/Gemini lenient fallback path のみ exercise される
   * (legacy shape 後方互換)。
   */
  原作者名: string | string[] | null;
  /**
   * 店舗名（複数の場合は「、」区切り）
   * @deprecated v1.2.0 以降は store.name を優先使用
   */
  店舗名: string;
  /** 開催期間 */
  開催期間: EventPeriod;
  /** 公式サイトURL */
  公式サイトURL: string;
  /** 略称（広く認知されているもののみ、なければnull） */
  略称: string | null;
  /** 複数店舗情報（生テキスト、なければnull） */
  複数店舗情報: string | null;
  /** キャラクター名リスト（明示的に記載されているもののみ） */
  キャラクター名: string[] | null;
  /** コラボのテーマ名 (描き下ろし・描き起こしのイラストのテーマのことが多い) */
  テーマ名: string | null;
  /**
   * 開催回数（第N弾形式に統一）
   * @since v2.3.0
   * @example "第2弾", "第3弾"
   * @description Vol.N, Season N 等は全て「第N弾」形式に変換される
   */
  開催回数: string | null;
  /** 特典ノベルティの名前の一覧 (2026-10-11 に配列へ。配布条件は含めない) */
  ノベルティ名: string[] | null;
  /** ノベルティ種類数（「全N種」形式） */
  ノベルティ種類数: string | null;
  /** メニュー種類数（「計NN種」形式） */
  メニュー種類数: string | null;
  /**
   * コラボグッズ名リスト。下層ページを読んだときは、会場で買えるグッズだけ (オンライン限定は除く)。
   * 本文の文 (リード文・グッズの節の導入文) では先頭の数件だけを使う (`goods-list.ts`)
   */
  グッズ名: string[] | null;
  /**
   * グッズの品名・価格・販売方法 (トップページと下層ページの抽出で読めたもの)。
   * グッズの節の末尾の一覧に使う
   */
  グッズ詳細リスト: SubpageGoodsItem[] | null;
  /** HTML から抽出したメニューの品目 (品目・価格・キャラクター)。Vision で空欄を埋めることがある */
  メニュー詳細リスト: ExtractionMenuItem[] | null;
  /** メニュー全体のコンセプトの説明 */
  メニューテーマ説明: string | null;
  /** 具体的な料理名の一覧 */
  具体的なメニュー名リスト: string[] | null;
  /** アニメ制作スタジオ名 (オリジナルアニメのリード文で使う) */
  スタジオ名: string | null;
  /** 監督名 */
  監督名: string | null;
  /** シリーズ名 */
  シリーズ名: string | null;
  /** グループか個人か (idol / youtuber / vtuber で、ページに書いてある時だけ。リード文の連体修飾語用) */
  グループ区分: GroupKind | null;
  /** アイドルの性別 (ページに書いてある時だけ) */
  性別: Gender | null;
  /** YouTuber がゲーム実況を主にしているか (ページに書いてある時だけ) */
  ゲーム実況: boolean | null;
  /** 店舗の住所（1店舗の場合のみ） */
  店舗の住所: string | null;
  /** 会場ごとの案内 (住所・営業時間・支払い方法・問い合わせ先。まとめの表に使う。one-more-time #420) */
  会場情報: VenueInfo[] | null;
  /**
   * 開催都道府県（日本語正式名称の配列）
   * @description 店舗名・住所から特定された都道府県
   * @see taxonomy.yaml axes.areas
   * @example ["東京都", "大阪府"]
   */
  開催都道府県: string[] | null;
  /** コピーライト表記 */
  コピーライト: string | null;
  /** 公式X（Twitter）の投稿URL */
  TwitterURL: string | null;
  /**
   * AIの判断理由（デバッグ用）
   * 主要な判断箇所についてAIがどのような根拠で結論に至ったかを記録。
   *
   * `ReasoningSchema` (extraction-response.ts) を SoT として derive し、hand-maintained subset
   * との drift を回避。全 15 field が `string | null`、_reasoning 自体は optional。lenient
   * fallback path では LLM が subset のみ返す可能性があるため `Partial<>` で type-safe に受ける。
   */
  _reasoning?: Partial<ExtractionReasoning>;
  /**
   * Sprint C-α で新設された「開催ブロック雛形」(B-1、旧 §11)。プロンプト応答の
   * `event_data` フィールドをそのまま受け渡す (未検証、`unknown` 型)。
   *
   * @description
   * Templates 側 (`revolution-templates/ai-writer/posts/yaml/collabo-cafe/pipeline/2-extraction.yaml`)
   * で output schema に追加された `event_data` を、`extraction.service.ts` は zod 検証せずに
   * 素通しする。orchestrator (`article-generation-mdx.service.ts`) 側で
   * `EventDataSchema.safeParse` により runtime shape 検証を実施する (Codex 中指摘 #3 対応)。
   *
   * `unknown` 型とすることで、直接プロパティアクセス (`event_data.occurrences[0]` 等) は
   * 型エラーで防がれ、必ず zod 検証を経由する契約を型で表現する。claude[bot] R1 (comment
   * #2 / #3 / #4 / #5 / #6) の型安全性ギャップ指摘への対応 (Sprint C-α PR #268 R1 対応)。
   */
  event_data?: unknown;
  /** Model used for extraction */
  model?: string;
  /** Token usage statistics for cost tracking */
  usage?: TokenUsage;
}

/**
 * 抽出サービス
 */
export class ExtractionService {
  private templateLoader: YamlTemplateLoaderService;
  private aiProvider: AiProvider;
  /** モジュール化テンプレートID */
  private readonly templateId = 'collabo-cafe';
  /** パイプラインID */
  private readonly pipelineId = PIPELINE_PROMPTS.extraction.pipelineId;

  constructor(templateLoader?: YamlTemplateLoaderService, aiProvider?: AiProvider) {
    this.templateLoader = templateLoader || new YamlTemplateLoaderService();
    this.aiProvider = aiProvider || createAiProvider();
  }

  /**
   * 公式サイトから記事生成に必要な情報を抽出
   * @param request 抽出リクエスト
   * @returns 抽出結果
   */
  async extractFromOfficialSite(request: ExtractionRequest): Promise<ExtractionResult> {
    try {
      console.log('[Extraction] 情報抽出開始:', request.primary_official_url);

      // モジュール化YAMLテンプレートを読み込み
      const template = await this.templateLoader.loadModularTemplate(
        this.templateId,
        this.pipelineId,
        { includeSections: false } // 情報抽出ではセクション不要
      );

      // プロンプトを構築（YAMLテンプレート全体を含む）
      const prompt = this.buildPrompt(template, request);

      // デバッグ: 送信プロンプトをログ出力
      if (
        process.env.DEBUG_EXTRACTION_PROMPT === 'true' &&
        !shouldSuppressInlinePromptDump('detail-extraction')
      ) {
        console.log('\n[Extraction] ========== 送信プロンプト全文 ==========');
        console.log(prompt);
        console.log('[Extraction] ========== プロンプト終了 ==========\n');
      }

      // AI Provider経由でAPI呼び出し。OpenAI Provider は responseSchema を honor して Structured
      // Outputs (strict mode) で event_data object の完全出力を強制する。
      // Gemini は responseJsonSchema で縛る。Anthropic には、このスキーマは複雑さの上限を超えるので
      // 送らない (判定は lib/ai/claude-output-format.ts の claudeSchemaLimitViolation)。その分は parseResponse が拾う。
      // ★ Phase 3.5 F: 「どの URL を使い、どの候補を使わなかったか」を入力ハッシュ
      //   とともに 1 レコードへ残す。
      //
      //   2026-08-11 の事案では `official_urls[]` に OSAKA ページが入っていたのに
      //   東京ページだけが抽出に渡っていた。候補一覧 (article-selection のログ) と
      //   使用 URL (本ステップのログ) が **65 行離れて出力されていた**ため、
      //   人手で突き合わせるまで誰も気づけなかった。同じ行に置けば一目で分かる。
      const candidateUrls = request.official_urls ?? [];
      const unusedUrls = candidateUrls.filter((url) => url !== request.primary_official_url);
      const inputHtmlSha256 = hashForAiCallRecord(request.page_content);

      console.log(
        `${getStepContext('detail-extraction', '入力')} 抽出対象: ${request.primary_official_url}`
      );
      console.log(
        `${getStepContext('detail-extraction', '入力')} 候補 ${candidateUrls.length} 件中 1 件を使用 / 未使用 ${unusedUrls.length} 件: ${
          unusedUrls.length > 0 ? unusedUrls.join(', ') : '(なし)'
        }`
      );
      console.log(
        `${getStepContext('detail-extraction', '入力')} 入力 HTML: ${request.page_content.length.toLocaleString()} chars sha256 ${inputHtmlSha256.slice(0, 12)}`
      );

      const response = await this.aiProvider.sendMessage(prompt, {
        stepId: 'detail-extraction',
        // ⚠️ 定義元は `compact-html.ts`。予算計算 (`NON_CONTENT_TOKENS_ESTIMATE`) が
        //    この値から導出されるため、ここでリテラルを書くと drift する。
        maxTokens: EXTRACTION_MAX_OUTPUT_TOKENS,
        temperature: 0.2, // 抽出は正確性を重視
        thinkingLevel: EXTRACTION_THINKING_LEVEL,
        responseFormat: 'json',
        responseSchema: EXTRACTION_RESPONSE_OPENAI_SCHEMA,
        recordContext: {
          usedUrl: request.primary_official_url,
          candidateUrls,
          unusedUrls,
          inputHtmlChars: request.page_content.length,
          inputHtmlSha256,
          // ⚠️ 観測専用。プロンプト (`prompt` 変数) には一切入っていない。
          //    **同階層へ spread しない** — 呼び出し元が `inputHtmlSha256` 等と同名の
          //    キーを積むと既存のログフィールドを黙って上書きする
          //    (claude[bot] 3 巡目指摘、2026-08-14 採用)。
          ...(request.observationContext ? { observation: request.observationContext } : {}),
        },
      });

      // AI APIのレスポンスをログ出力
      console.log('\n[Extraction] === AI APIレスポンス ===');
      console.log(`[Extraction] model: ${response.model}`);
      console.log('[Extraction] === レスポンス終了 ===\n');

      // レスポンスをパース
      const result = this.parseResponse(
        response.content,
        request.primary_official_url,
        response.model,
        response.usage,
        referenceYearOf(request),
      );

      console.log('[Extraction] 抽出完了:', {
        作品名: result.作品名,
        店舗名: result.店舗名,
        開催期間: result.開催期間,
      });

      return result;
    } catch (error) {
      console.error('[Extraction] 情報抽出エラー:', error);
      throw new Error(
        `情報抽出失敗: ${error instanceof Error ? error.message : 'Unknown error'}`,
        { cause: error }
      );
    }
  }

  /**
   * プロンプトを構築
   * @param template モジュール化YAMLテンプレート
   * @param request リクエストデータ
   * @returns 完成したプロンプト
   */
  private buildPrompt(
    template: MergedModularTemplate,
    request: ExtractionRequest
  ): string {
    // YAMLテンプレートのルール定義をプロンプトに含める
    const rulesSection = this.buildRulesSection(template);
    // サイトの HTML から読んだ文字列なので、JSON の配列として渡し、指示と区別できるようにする
    const copyrightNotices = request.copyright_notices ?? [];

    // ⚠️ 予算超過分は LLM へ届かない。上限とサロゲート安全な切り詰めは
    //    `compact-html.ts` の `truncateForLlm` が唯一の定義元 (ここでリテラルを
    //    書くと、圧縮側の警告閾値と drift して「警告は出ないのに切り捨てられている」
    //    状態になる)。
    const { text: pageContent, truncated } = truncateForLlm(request.page_content);

    // 最終プロンプトを構築
    return `${template.prompts[PIPELINE_PROMPTS.extraction.promptKey]}

${rulesSection}

---

## 入力データ

- primary_official_url: ${request.primary_official_url}
- 基準年: ${referenceYearOf(request)}年
- 公式サイトの著作権表記: ${copyrightNotices.length > 0 ? JSON.stringify(copyrightNotices) : 'なし'}
- ページコンテンツ:

${pageContent}${truncated ? '\n...(truncated)' : ''}

---

上記のページコンテンツを解析し、JSON形式でのみ出力してください。`;
  }

  /**
   * モジュール化YAMLテンプレートからルール定義セクションを構築
   * @param template モジュール化YAMLテンプレート
   * @returns ルール定義のテキスト
   */
  private buildRulesSection(template: MergedModularTemplate): string {
    const sections: string[] = [];

    // 抽出対象フィールド定義
    const extractionFields = (template as any).extraction_fields;
    if (extractionFields) {
      let fieldsText = '## 抽出対象フィールド\n\n### 必須フィールド\n';
      if (extractionFields.required) {
        for (const field of extractionFields.required) {
          fieldsText += `- **${field.name}** (${field.type}): ${field.extraction_hint || ''}\n`;
        }
      }
      fieldsText += '\n### オプションフィールド\n';
      if (extractionFields.optional) {
        for (const field of extractionFields.optional) {
          fieldsText += `- **${field.name}** (${field.type}): ${field.extraction_hint || ''}\n`;
        }
      }
      sections.push(fieldsText);
    }

    // メディアタイプ判定ロジック（v2.0.0: media_type_detection）
    if (template.logic?.media_type_detection) {
      sections.push(`## メディアタイプ判定ロジック

${template.logic.media_type_detection}`);
    }

    // 原作タイプ判定ロジック（v2.0.0: source_type_detection）
    if (template.logic?.source_type_detection) {
      sections.push(`## 原作タイプ判定ロジック

${template.logic.source_type_detection}`);
    }

    // 原作者抽出ロジック
    if (template.logic?.author_extraction) {
      sections.push(`## 原作者名抽出ルール

${template.logic.author_extraction}`);
    }

    // 日付正規化ロジック
    if (template.logic?.date_normalization) {
      sections.push(`## 日付の正規化ルール

${template.logic.date_normalization}`);
    }

    // 店舗名正規化ロジック
    if (template.logic?.store_name_normalization) {
      sections.push(`## 店舗名の正規化ルール

${template.logic.store_name_normalization}`);
    }

    // 出力形式の定義
    if (template.output?.schema) {
      const schemaStr = typeof template.output.schema === 'string'
        ? template.output.schema
        : JSON.stringify(template.output.schema, null, 2);
      sections.push(`## 出力形式（JSON Schema）

\`\`\`json
${schemaStr}
\`\`\``);
    }

    return sections.join('\n\n');
  }

  /**
   * AI APIからのレスポンスをパース
   * @param response レスポンステキスト
   * @param officialUrl 公式サイトURL
   * @param model 使用したモデル名
   * @param usage トークン使用量
   * @param referenceYear 年の無い開始日に補う年 (省略時は現在の年)
   * @returns パース済みの抽出結果
   */
  private parseResponse(
    response: string,
    officialUrl: string,
    model?: string,
    usage?: TokenUsage,
    referenceYear: number = new Date().getFullYear(),
  ): ExtractionResult {
    try {
      let jsonData: any;

      // JSONを抽出してパース
      try {
        jsonData = JSON.parse(response.trim());
      } catch (directParseError) {
        jsonData = pickExtractionJson(response);
      }

      // Runtime validation against ExtractionResponseSchema.
      // OpenAI strict mode and Gemini's responseJsonSchema enforce the schema server-side, but the
      // schema is too complex for Anthropic structured outputs, so Claude is not bound — this safeParse closes
      // the gap so provider-agnostic downstream code sees the same contract. On mismatch we log
      // a warning and fall through to the lenient legacy path so a single hallucinated enum
      // value or missing optional field doesn't abort the whole extraction (defense-in-depth,
      // not a hard gate).
      const parsed = ExtractionResponseSchema.safeParse(jsonData);
      if (!parsed.success) {
        console.warn(
          '[Extraction] ExtractionResponseSchema.safeParse failed — falling back to lenient parse. Provider may be non-strict (Anthropic/Gemini) or LLM emitted off-schema fields.',
          { issues: parsed.error.issues.slice(0, 5) }
        );
      } else {
        // Replace with the validated shape. `jsonData` は below の property access で `any` として
        // 使われ続けるが、`parsed.data` は `ExtractionResponse` 型として narrowed 済 = 内部で保持
        // される値の shape は保証される (documentation-only な `satisfies` は避け、明示的な typed
        // local variable で narrowing を表現)。
        const validated: ExtractionResponse = parsed.data;
        jsonData = validated;
      }

      // === 新構造の取得（複数作品コラボ対応 v1.2.0） ===
      const works: WorkEntry[] | undefined = jsonData.works;
      const store: StoreEntry | undefined = jsonData.store;
      const isMultiWork = works ? works.length > 1 : false;

      // === 後方互換性: derived_variables からの値取得 + フォールバック ===
      let workTitle = jsonData.作品名;
      let storeName = jsonData.店舗名;

      // 新構造から後方互換性フィールドを導出（derived_variables が適用されていない場合）
      if (!workTitle && works && works.length > 0) {
        const primaryWork = works.find(w => w.is_primary) || works[0];
        workTitle = primaryWork.title;
        console.log('[Extraction] 後方互換性: works[] から作品名を導出:', workTitle);
      }

      if (!storeName && store) {
        storeName = store.name;
        console.log('[Extraction] 後方互換性: store から店舗名を導出:', storeName);
      }

      // === 必須フィールドの検証（新旧両対応） ===
      if (!workTitle) {
        throw new MissingWorkTitleError();
      }
      if (!storeName) {
        throw new Error('Missing required field: 店舗名 (or store.name)');
      }
      if (!jsonData.開催期間) {
        throw new Error('Missing required field: 開催期間');
      }

      // 開催期間の新構造を構築（年またぎ対応 v2.0.0）
      const currentYear = `${referenceYear}年`;
      const eventPeriod: EventPeriod = {
        開始: {
          年: jsonData.開催期間?.開始?.年 || currentYear,
          日付: jsonData.開催期間?.開始?.日付 || '',
        },
        終了: {
          年: jsonData.開催期間?.終了?.年 ?? null,
          日付: jsonData.開催期間?.終了?.日付 ?? null,
          未定: jsonData.開催期間?.終了?.未定 ?? false,
        },
      };

      // パース済みデータをログ出力
      console.log('\n[Extraction] === パース済みデータ ===');

      // 新構造のログ（存在する場合）
      if (works) {
        console.log('🆕 works[] (v1.2.0):', JSON.stringify(works, null, 2));
        console.log('🆕 is_multi_work_collaboration:', isMultiWork);
      }
      if (store) {
        console.log('🆕 store (v1.2.0):', JSON.stringify(store, null, 2));
      }

      // 後方互換性フィールドのログ
      console.log('作品名:', workTitle);
      console.log('メディアタイプ:', jsonData.メディアタイプ);
      console.log('原作タイプ:', jsonData.原作タイプ);
      console.log('原作者有無:', jsonData.原作者有無);
      console.log('原作者名:', jsonData.原作者名);
      console.log('店舗名:', storeName);
      console.log('開催期間:', JSON.stringify(eventPeriod, null, 2));

      // _reasoning があればログ出力（デバッグ用）
      if (jsonData._reasoning) {
        console.log('\n[Extraction] === AI判断理由 (_reasoning) ===');
        if (jsonData._reasoning.開催期間) {
          console.log('📅 開催期間:', jsonData._reasoning.開催期間);
        }
        if (jsonData._reasoning.メディアタイプ) {
          console.log('🎬 メディアタイプ:', jsonData._reasoning.メディアタイプ);
        }
        if (jsonData._reasoning.原作タイプ) {
          console.log('📚 原作タイプ:', jsonData._reasoning.原作タイプ);
        }
        if (jsonData._reasoning.原作者名) {
          console.log('✍️ 原作者名:', jsonData._reasoning.原作者名);
        }
        console.log('[Extraction] === 判断理由終了 ===');
      }

      console.log('[Extraction] === 詳細終了 ===\n');

      return {
        // === 新構造（複数作品コラボ対応 v1.2.0） ===
        works,
        store,
        is_multi_work_collaboration: isMultiWork,

        // === 後方互換性フィールド ===
        // 作品名/店舗名 は上記 `works[]`/`store` から導出済み変数を使用。
        // OpenAI strict mode success path では safeParse が top-level `作品名`/`店舗名` を strip
        // するため、`jsonData.作品名`/`jsonData.店舗名` は事実上 lenient fallback path のみで生きる
        // (`複数店舗情報` と同構造)。ここで直接読まないのは意図的。
        作品名: workTitle,
        メディアタイプ: jsonData.メディアタイプ || 'anime',
        ...(jsonData.メディアタイプ ? {} : { メディアタイプ補完: true }),
        原作タイプ: jsonData.原作タイプ || 'other',
        原作者有無: jsonData.原作者有無 ?? false,
        原作者名: jsonData.原作者名 || null,
        店舗名: storeName,
        開催期間: eventPeriod,
        公式サイトURL: officialUrl,
        略称: jsonData.略称 || null,
        // `ExtractionResponseSchema` は default (non-passthrough) の `z.object()` を使うため、
        // safeParse success 時に top-level legacy field は全て silently strip される。
        // 現状 fallback が必要な legacy field は以下の enumerated set のみ:
        //   - 作品名 (works[] 経由で導出、上記 workTitle 参照)
        //   - 店舗名 (store 経由で導出、上記 storeName 参照)
        //   - 複数店舗情報 (store.multiple_locations 経由、本行)
        // 将来 YAML `extraction_fields` に新 legacy field を追加する場合は、ここに同パターンの
        // fallback を追加するか、または `ExtractionResponseSchema` にも declare すること。
        複数店舗情報: jsonData.複数店舗情報 || jsonData.store?.multiple_locations || null,
        キャラクター名: toStringList(jsonData.キャラクター名),
        テーマ名: jsonData.テーマ名 || null,
        開催回数: jsonData.開催回数 || null,
        ノベルティ名: toNoveltyNames(jsonData.ノベルティ名),
        ノベルティ種類数: jsonData.ノベルティ種類数 || null,
        メニュー種類数: jsonData.メニュー種類数 || null,
        グッズ名: toStringList(jsonData.グッズ名),
        // トップページに書かれた価格・販売方法 (one-more-time #420)。下層ページの抽出があれば、そちらを優先して合わせる
        グッズ詳細リスト: toGoodsItems(jsonData.グッズ詳細リスト),
        // 以前は返り値に入れておらず、本文の生成まで届いていなかった (SoT §3.3 の「捨てられている項目」)
        メニュー詳細リスト: toExtractionMenuItems(jsonData.メニュー詳細リスト),
        メニューテーマ説明: toOptionalString(jsonData.メニューテーマ説明) ?? null,
        具体的なメニュー名リスト: toStringList(jsonData.具体的なメニュー名リスト),
        スタジオ名: toOptionalString(jsonData.スタジオ名) ?? null,
        監督名: toOptionalString(jsonData.監督名) ?? null,
        シリーズ名: toOptionalString(jsonData.シリーズ名) ?? null,
        // 決まった値以外 (緩い解析の経路で LLM が書いた語など) は null にする (推測で埋めない)
        グループ区分: GroupKindEnum.safeParse(jsonData.グループ区分).data ?? null,
        性別: GenderEnum.safeParse(jsonData.性別).data ?? null,
        ゲーム実況: typeof jsonData.ゲーム実況 === 'boolean' ? jsonData.ゲーム実況 : null,
        店舗の住所: jsonData.店舗の住所 || null,
        会場情報: toVenueInfo(jsonData.会場情報),
        開催都道府県: jsonData.開催都道府県 || null,
        コピーライト: jsonData.コピーライト || null,
        TwitterURL: jsonData.TwitterURL || null,
        _reasoning: jsonData._reasoning || undefined,
        // Sprint C-α (PR #268 R1 対応、claude[bot] comment #2-#6 型安全性ギャップ指摘):
        // Templates 側 (`2-extraction.yaml` v2.1.0) が LLM 応答に追加する `event_data`
        // (B-1、旧 §11 開催ブロック雛形) を素通しする。値の検証は orchestrator 側の
        // `EventDataSchema.safeParse` (`article-generation-mdx.service.ts`) が担当。
        // `ExtractionResult.event_data` は `unknown` 型なので、直接プロパティアクセスは
        // 型エラーで防がれ、必ず zod 検証を経由する契約を型で表現する。
        event_data: jsonData.event_data,
        model,
        usage,
      };
    } catch (error) {
      console.error('[Extraction] Failed to parse response:', error);
      throw new Error(
        `Failed to parse extraction response: ${error instanceof Error ? error.message : 'Unknown error'}`,
        { cause: error }
      );
    }
  }
}

/**
 * シングルトンインスタンス（遅延初期化）
 *
 * @description
 * モジュールロード時ではなく、初回アクセス時にインスタンスを生成します。
 * これにより、環境変数（.env.local）が読み込まれた後にAIプロバイダーが
 * 初期化されることを保証します。
 */
let _extractionService: ExtractionService | null = null;

export function getExtractionService(): ExtractionService {
  if (!_extractionService) {
    _extractionService = new ExtractionService();
  }
  return _extractionService;
}

/**
 * @deprecated Use getExtractionService() instead
 * シングルトンインスタンスへの直接アクセスは非推奨です。
 * 遅延初期化のため、getExtractionService() を使用してください。
 */
export const extractionService = {
  get instance() {
    return getExtractionService();
  },
  extractFromOfficialSite: (request: ExtractionRequest) =>
    getExtractionService().extractFromOfficialSite(request),
};

/** The year for dates written without one: `reference_year`, or the current year */
function referenceYearOf(request: Pick<ExtractionRequest, 'reference_year'>): number {
  return request.reference_year ?? new Date().getFullYear();
}
