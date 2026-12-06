/**
 * Claude の Vision が返す「生の答え」の形 (カテゴリごと)。structured outputs のスキーマとして Claude に渡す。
 *
 * 形は Templates の `pipeline/1.5-vision-extraction.yaml` の各プロンプトの「出力形式（JSON）」の例に合わせる。
 * 読んだ後は `normalizeVisionResponse` がそろえるので、ここは Claude に JSON だけを、この形で返させるための物。
 * Gemini の Vision は `responseMimeType` で JSON を縛っていて、このスキーマは使わない (omt #409)。
 *
 * `shared/schemas/vision-api-extraction.ts` はそろえた後の最終の形で、provider の生の形はここ
 * (apps/ai-writer の中) に閉じる (同ファイルの方針)。
 */

import { z } from 'zod';
import { zodToOpenAiSchema } from '@/lib/utils/zod-to-openai-schema';
import type { VisionExtractionCategory } from './category-prompt-resolver';

const PriceTaxType = z.enum(['included', 'excluded']).nullable();

const RawMenuResponseSchema = z.object({
  menuItems: z.array(
    z.object({
      name: z.string(),
      price: z.number().nullable(),
      priceTaxType: PriceTaxType,
      characterName: z.array(z.string()),
      description: z.string().nullable(),
      hasNovelty: z.boolean(),
      noveltyCondition: z.string().nullable(),
      confidence: z.number(),
    })
  ),
  metadata: z.object({
    imageQuality: z.string(),
    hasComingSoonNotice: z.boolean(),
    imagesWithItems: z.array(z.number()),
    extractionDifficulty: z.string(),
  }),
});

const RawGoodsResponseSchema = z.object({
  goodsItems: z.array(
    z.object({
      name: z.string(),
      characterName: z.array(z.string()),
      price: z.number().nullable(),
      priceTaxType: PriceTaxType,
      variantCount: z.number().nullable(),
      isRandomSale: z.boolean(),
      confidence: z.number(),
    })
  ),
  metadata: z.object({
    imageQuality: z.string(),
    hasComingSoonNotice: z.boolean(),
    imagesWithItems: z.array(z.number()),
  }),
});

const RawNoveltyResponseSchema = z.object({
  noveltyItems: z.array(
    z.object({
      name: z.string(),
      condition: z.string().nullable(),
      variantCount: z.number().nullable(),
      isRandom: z.boolean(),
      characterName: z.array(z.string()),
      confidence: z.number(),
    })
  ),
  metadata: z.object({
    imageQuality: z.string(),
    hasComingSoonNotice: z.boolean(),
    imagesWithItems: z.array(z.number()),
  }),
});

const RAW_RESPONSE_JSON_SCHEMAS: Record<VisionExtractionCategory, Record<string, unknown>> = {
  menu: zodToOpenAiSchema(RawMenuResponseSchema, 'ClaudeVisionMenuResponse').schema,
  goods: zodToOpenAiSchema(RawGoodsResponseSchema, 'ClaudeVisionGoodsResponse').schema,
  novelty: zodToOpenAiSchema(RawNoveltyResponseSchema, 'ClaudeVisionNoveltyResponse').schema,
};

/** カテゴリの生の答えの JSON Schema。知らないカテゴリなら undefined (スキーマなしで送る) */
export function claudeVisionResponseJsonSchema(category: string): Record<string, unknown> | undefined {
  return Object.hasOwn(RAW_RESPONSE_JSON_SCHEMAS, category)
    ? RAW_RESPONSE_JSON_SCHEMAS[category as VisionExtractionCategory]
    : undefined;
}
