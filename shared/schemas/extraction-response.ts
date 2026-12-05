import { z } from 'zod';

import { EventTypeSlugSchema } from './category';
import { EVENT_SLUG_REGEX } from './event';
import { EventDataOccurrenceSchema } from './mdx-frontmatter';
import { MediaTypeEnum } from './media-type';
import { SubpageGoodsItemSchema } from './subpage-extraction-response';
import { TITLE_SLUG_REGEX } from './title';

/**
 * Schema-SDD 真実源: extraction step (`2-extraction.yaml`) の LLM 応答 top-level JSON。
 *
 * OpenAI Structured Outputs (json_schema strict mode) に渡すため、以下の strict 準拠制約を満たす:
 * - すべての `properties` を `required` 化 (`.optional()` 不使用、null 許容は `.nullable()`)
 * - `additionalProperties: false` は adapter 層 (`zod-to-openai-schema.ts`) で全 object に自動付与
 *
 * `2-extraction.yaml` の `output.schema` と 1:1 対応。未知フィールドが LLM 応答に混入するのを防ぐ
 * と同時に、strict mode の `additionalProperties: false` を通じて `event_data` object を強制出力
 * させる。
 */

/**
 * メディアタイプ enum。値の定義は `media-type.ts` (記事の frontmatter・DB と共有するため)。
 * 既存の import 先を変えないよう、ここから re-export する。
 */
export { MediaTypeEnum };

/**
 * 原作タイプ enum。`SourceType` type は `z.infer<typeof SourceTypeEnum>` で derive し、
 * hand-maintained TS union との drift を回避する。
 */
export const SourceTypeEnum = z.enum([
  'manga_based',
  'novel_based',
  // 2026-11-30 追加: 絵本が原作 (表記「絵本」、敬称「先生」)。novel_based だとリード文が「小説」になるため
  'picture_book_based',
  'original_with_creator',
  'game_creator_based',
  'music_creator_based',
  'illustrator_based',
  'original_anime',
  'studio_production',
  'game_original',
  'character_brand',
  'vocaloid_character',
  'youtuber',
  'idol',
  'voice_actor',
  'tokusatsu',
  'other',
]);

const WorkEntrySchema = z.object({
  title: z.string(),
  /**
   * 英語タイトル (slug 生成用、`WorkEntry` interface 経由で slug-generation service が使用)。
   * strict mode ではオブジェクトから未宣言 property が silent drop されるため、safeParse 経由でも
   * 保持されるよう schema に明示。`.nullable()` で LLM が省略できる契約。
   */
  title_en: z.string().nullable(),
  is_primary: z.boolean(),
  /**
   * この作品の媒体 (2026-11-30 追加)。コラボの作品ごとに違う (例: YouTuber とキャラクター)。
   * 記事の `event_data.title_media` の元になる。判断できなければ null。
   *
   * `.catch(null)`: JSON Schema では必須のまま (strict mode)、読む時は項目が無い・知らない値でも null にする。
   * 作品ごとの媒体は補助の情報なので、これのために抽出全体を寛容な読み取りへ落とさない
   * (スキーマで縛らない Anthropic の応答や、プロンプトにまだ項目が無い間)
   */
  media_type: MediaTypeEnum.nullable().catch(null),
});

const StoreSchema = z.object({
  name: z.string(),
  multiple_locations: z.string().nullable(),
});

const EventPeriodSchema = z.object({
  開始: z.object({
    年: z.string(),
    日付: z.string(),
  }),
  終了: z.object({
    年: z.string().nullable(),
    日付: z.string().nullable(),
    未定: z.boolean(),
  }),
});

/**
 * HTML から抽出したメニューの 1 品。価格が書かれていない品目も載せる (2026-10-11 の方針) ため
 * `price` は nullable。税込・税抜は公式に書かれているときだけ付ける (例: "1,650円(税込)" / "1,650円")。
 */
const MenuItemSchema = z.object({
  character: z.string().nullable(),
  name: z.string(),
  price: z.string().nullable(),
  imageUrl: z.string().nullable(),
  copyright: z.string().nullable(),
});

/**
 * `event_data` schema の strict-mode 変種。
 *
 * mdx-frontmatter.ts の `EventDataSchema` は outer level で `supplementary_category_slugs` /
 * `occurrences` に `.optional()` を持ち OpenAI strict mode 非対応のため、outer level のみ
 * strict 変種をインライン定義。inner `EventDataOccurrenceSchema` は既に strict-mode 適合
 * (全 field required, `.nullable()` 併用) のため mdx-frontmatter から直接 import して drift を
 * 回避。`EventDataSchema.safeParse(strict output)` は相互互換で成功する。
 */
const StrictEventDataSchema = z.object({
  // ★ strict mode は全 field required。`event_data` は生成側が必ず出すため required でよい
  //   (frontmatter 読み取り側の `EventDataSchema` は既存記事互換で optional にしている)。
  event_name: z.string().min(1),
  event_slug: z.string().regex(EVENT_SLUG_REGEX),
  // 種別は 5 つの enum で縛る (企画の URL の第 1 階層になるため、2026-11-03)。
  // OpenAI の strict mode / Gemini の responseJsonSchema では生成時点で 5 つ以外を出せない。
  // ⚠️ Anthropic にはこのスキーマを渡していない (structured outputs の複雑さの上限を超えるため。
  //    omt #409)。そのため本 schema の safeParse に落ちても
  //    警告を出して緩い解析に進み (`extraction.service.ts`)、5 つ以外の slug は記事まで届いて、
  //    取り込みで `unknown_primary_category` (G1c) として保留になる。補助タグに受け皿の `other` は入れない。
  primary_category_slug: EventTypeSlugSchema,
  title_slugs: z.array(z.string().regex(TITLE_SLUG_REGEX)),
  supplementary_category_slugs: z.array(EventTypeSlugSchema.exclude(['other'])).max(2),
  occurrences: z.array(EventDataOccurrenceSchema),
});

/**
 * `_reasoning` schema。全 field を `.nullable()` にすることで、VTuber / character-brand /
 * idol などの「該当なし」が正当なイベントで LLM が hallucinated filler ('該当なし' / '不明' 等)
 * を強制されないようにする。strict mode で全 required にすると schema-conform pressure で
 * false reasoning が混入する回帰を回避。
 */
export const ReasoningSchema = z.object({
  works: z.string().nullable(),
  work_vs_store: z.string().nullable(),
  store: z.string().nullable(),
  開催期間: z.string().nullable(),
  メディアタイプ: z.string().nullable(),
  原作タイプ: z.string().nullable(),
  原作者名: z.string().nullable(),
  スタジオ名: z.string().nullable(),
  監督名: z.string().nullable(),
  シリーズ名: z.string().nullable(),
  グループ区分: z.string().nullable(),
  性別: z.string().nullable(),
  ゲーム実況: z.string().nullable(),
  開催都道府県: z.string().nullable(),
  メニュー詳細リスト: z.string().nullable(),
  メニューテーマ説明: z.string().nullable(),
  具体的なメニュー名リスト: z.string().nullable(),
  event_data_reason: z.string().nullable(),
});

/** グループか個人か (idol / youtuber / vtuber で、ページに書いてある時だけ。リード文の連体修飾語用) */
export const GroupKindEnum = z.enum(['group', 'solo']);
/** アイドルの性別 (ページに書いてある時だけ) */
export const GenderEnum = z.enum(['female', 'male', 'mixed']);
export type GroupKind = z.infer<typeof GroupKindEnum>;
export type Gender = z.infer<typeof GenderEnum>;

/**
 * 会場ごとの案内 (まとめの表の営業時間・支払い方法・地図・お問い合わせ。one-more-time #420)。
 * ページに書かれている値だけ。無い項目は null (表の行ごと出さない)
 */
export const VenueInfoSchema = z.object({
  /** occurrences[].venue_label と同じ書き方 (ブランド名 + 半角スペース + 店舗名) */
  会場名: z.string(),
  // 値は .catch(null): スキーマに縛られない provider (Claude) が null のキーを省いても、要素ごと・一覧ごと落とさない
  住所: z.string().nullable().catch(null),
  営業時間: z.string().nullable().catch(null),
  支払い方法: z.string().nullable().catch(null),
  /** 問い合わせ先 (メールアドレス・電話番号など、ページに書かれた物) */
  問い合わせ先: z.string().nullable().catch(null),
});
export type VenueInfo = z.infer<typeof VenueInfoSchema>;

/** トップページのグッズの品目 (`SubpageGoodsItemSchema` の値を .catch(null) にした物。値の欠けで一覧ごと落とさない) */
const ExtractionGoodsItemSchema = SubpageGoodsItemSchema.extend({
  price: SubpageGoodsItemSchema.shape.price.catch(null),
  sales: SubpageGoodsItemSchema.shape.sales.catch(null),
});

export const ExtractionResponseSchema = z.object({
  works: z.array(WorkEntrySchema).min(1).max(4),
  store: StoreSchema,
  メディアタイプ: MediaTypeEnum,
  原作タイプ: SourceTypeEnum,
  原作者有無: z.boolean(),
  原作者名: z.array(z.string()).nullable(),
  スタジオ名: z.string().nullable(),
  監督名: z.string().nullable(),
  シリーズ名: z.string().nullable(),
  グループ区分: GroupKindEnum.nullable(),
  性別: GenderEnum.nullable(),
  /** YouTuber がゲーム実況を主にしているか (ページに書いてある時だけ) */
  ゲーム実況: z.boolean().nullable(),
  開催期間: EventPeriodSchema,
  公式サイトURL: z.string(),
  略称: z.string().nullable(),
  キャラクター名: z.array(z.string()).nullable(),
  テーマ名: z.string().nullable(),
  /**
   * 開催回数 (「第N弾」形式、v2.3.0)。downstream `article-generation-mdx.extractedEventNumber`
   * + title-generation quality score が参照するため、YAML `extraction_fields` にあり
   * `output.schema` に未追加だった穴を Zod 側で明示 declare する。
   */
  開催回数: z.string().nullable(),
  /** ノベルティの名前の一覧 (2026-10-11 に文字列から配列へ。配布条件は含めない) */
  ノベルティ名: z.array(z.string()).nullable(),
  ノベルティ種類数: z.string().nullable(),
  メニュー種類数: z.string().nullable(),
  グッズ名: z.array(z.string()).nullable(),
  メニュー詳細リスト: z.array(MenuItemSchema).nullable(),
  メニューテーマ説明: z.string().nullable(),
  具体的なメニュー名リスト: z.array(z.string()).nullable(),
  店舗の住所: z.string().nullable(),
  /** 会場ごとの案内 (one-more-time #420)。項目が無い・形が違う時は null (抽出全体を落とさない) */
  会場情報: z.array(VenueInfoSchema).nullable().catch(null),
  /** グッズの品名・価格・販売方法 (ページに書かれていれば。one-more-time #420) */
  グッズ詳細リスト: z.array(ExtractionGoodsItemSchema).nullable().catch(null),
  開催都道府県: z.array(z.string()).nullable(),
  コピーライト: z.string().nullable(),
  TwitterURL: z.string().nullable(),
  event_data: StrictEventDataSchema,
  _reasoning: ReasoningSchema,
});

export type ExtractionResponse = z.infer<typeof ExtractionResponseSchema>;
export type ExtractionMenuItem = z.infer<typeof MenuItemSchema>;

/** Zod SoT から derive、hand-maintained TS union / interface との drift を排除。 */
export type MediaType = z.infer<typeof MediaTypeEnum>;
export type SourceType = z.infer<typeof SourceTypeEnum>;
export type ExtractionReasoning = z.infer<typeof ReasoningSchema>;
