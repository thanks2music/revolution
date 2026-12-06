import { z } from 'zod';
import { TokenUsageSchema, type TokenUsage } from './ai-provider-response';

/**
 * Schema-SDD 真実源: Vision API extraction result (Templates v1.2 SoT).
 *
 * Truth basis: `revolution-templates/ai-writer/posts/yaml/collabo-cafe/pipeline/
 * 1.5-vision-extraction.yaml`:
 *   - `output_schema.visionExtraction.{menuItems,goodsItems,noveltyItems}` shape
 *   - v1.2 additions: `hasNovelty` / `noveltyCondition` (menu),
 *     `isRandomSale` (goods), `isRandom` (novelty), `confidence` (goods/novelty)
 *   - v1.2 structural change: `noveltyItem` (single) → `noveltyItems[]` (array)
 *
 * `RawClaudeResponse` / `RawVisionResponse` (provider raw shape) は本ファイルに
 * 含めない。各 service 実装の internal な変換境界として apps/ai-writer 配下に閉じる。
 * shared/schemas は typed の最終戻り値の契約のみを保持する (SoC: 境界スキーマ集約)。
 */

/** 価格が税込か税抜か (画像に書かれているときだけ)。 */
export const PriceTaxTypeSchema = z.enum(['included', 'excluded']);

export const MenuItemSchema = z.object({
  /** Menu item name (as written in the image). */
  name: z.string(),
  /** Tax-included price preferred. */
  price: z.number().optional(),
  /** Whether the image says the price includes or excludes tax. Absent when the image does not say. (Templates v1.4) */
  priceTaxType: PriceTaxTypeSchema.optional(),
  /** Character names. Empty array (not null) when no characters. */
  characterName: z.array(z.string()),
  /** Whether this menu item has an attached novelty/bonus. (Templates v1.2) */
  hasNovelty: z.boolean(),
  /**
   * Distribution condition for the attached novelty. (Templates v1.2)
   * `.nullable()` because OpenAI returns `null` (not omitted) for items with no novelty.
   */
  noveltyCondition: z.string().nullable().optional(),
  /**
   * @deprecated Use `hasNovelty` + `noveltyCondition` (Templates v1.2 alignment).
   * Retained for backward compatibility with pre-v1.2 prompt outputs.
   */
  bonus: z.string().optional(),
  description: z.string().optional(),
  notes: z.string().optional(),
  remarks: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export const GoodsItemSchema = z.object({
  name: z.string(),
  price: z.number().optional(),
  priceTaxType: PriceTaxTypeSchema.optional(),
  variantCount: z.number().optional(),
  variantDetails: z.string().optional(),
  /** Character names. Empty array (not null) when no characters. */
  characterName: z.array(z.string()),
  /** Whether this goods item is sold via random/blind-bag distribution. (Templates v1.2) */
  isRandomSale: z.boolean(),
  /** Per-item extraction confidence. (Templates v1.2) */
  confidence: z.number().min(0).max(1).optional(),
});

export const NoveltyItemSchema = z.object({
  name: z.string(),
  condition: z.string().optional(),
  variantCount: z.number().optional(),
  /** Character names. Empty array (not null) when no characters. */
  characterName: z.array(z.string()),
  /** Whether this novelty is distributed randomly (vs. selectable). (Templates v1.2) */
  isRandom: z.boolean(),
  /** Per-item extraction confidence. (Templates v1.2) */
  confidence: z.number().min(0).max(1).optional(),
  notes: z.string().optional(),
  remarks: z.string().optional(),
});

/**
 * Re-export from `ai-provider-response` to keep token-usage shape unified
 * across AI Provider and Vision API contracts.
 */
export { TokenUsageSchema as TokensUsedSchema };

export const VisionExtractionMetadataSchema = z.object({
  hasComingSoonNotice: z.boolean().optional(),
  /** Numbers of the images (from the label put before each image) the items were read from. Ascending, unique */
  imagesWithItems: z.array(z.number().int().positive()).optional(),
  totalImagesAnalyzed: z.number().int().nonnegative().optional(),
  tokensUsed: TokenUsageSchema.optional(),
});

/**
 * Top-level Vision API extraction result.
 *
 * Empty-arrays contract (intentional, do not "fix" by throwing):
 * Anthropic and OpenAI Vision APIs return 200 OK + empty arrays for unreachable,
 * invalid, or content-less images — they do NOT raise an exception. The service
 * resolves with `{menuItems: [], goodsItems: [], noveltyItems: []}` and a low
 * confidence in those cases. This is the expected contract for callers; do not
 * add HEAD preflight or empty-detection error-throwing without explicit design
 * review (such logic introduces false positives on legitimately empty pages).
 *
 * Gemini (`google`) は画像 URL の直渡しができず service 側でダウンロードするが、
 * 取得できなかった画像は除外して続行し、全滅時も 0 枚で呼んで空配列を返すことで
 * 上記の契約を揃えている (`gemini-vision.service.ts` の `fetchImages`)。
 *
 * Verified by `__tests__/e2e/vision-api-pipeline.e2e.test.ts`'s
 * "should return empty result when image URL is unreachable" (LIVE_API gated).
 */
export const VisionExtractionResultSchema = z.object({
  visionExtraction: z.object({
    confidence: z.number().min(0).max(1),
    provider: z.enum(['openai', 'anthropic', 'google']),
    timestamp: z.string(),
    menuItems: z.array(MenuItemSchema),
    goodsItems: z.array(GoodsItemSchema),
    noveltyItems: z.array(NoveltyItemSchema),
    metadata: VisionExtractionMetadataSchema.optional(),
  }),
});

export type PriceTaxType = z.infer<typeof PriceTaxTypeSchema>;
export type MenuItem = z.infer<typeof MenuItemSchema>;
export type GoodsItem = z.infer<typeof GoodsItemSchema>;
export type NoveltyItem = z.infer<typeof NoveltyItemSchema>;
export type TokensUsed = TokenUsage;
export type VisionExtractionMetadata = z.infer<typeof VisionExtractionMetadataSchema>;
export type VisionExtractionResult = z.infer<typeof VisionExtractionResultSchema>;
