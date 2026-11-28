import { z } from 'zod';

/**
 * `pipeline/4-content.yaml` の応答 (記事本文の MDX)。
 *
 * provider に JSON Schema として渡し、応答の形を縛る (omt #409)。
 * OpenAI の Structured Outputs (strict) に通すため、項目は必須にする。
 */
export const ContentGenerationResponseSchema = z.object({
  /** menu / novelty / goods / summary を結合した MDX。lead は含めない */
  content: z.string(),
  /** 書いたセクションの ID */
  generatedSections: z.array(z.string()),
  /** 書かなかったセクションの ID */
  skippedSections: z.array(z.string()),
});

export type ContentGenerationResponse = z.infer<typeof ContentGenerationResponseSchema>;
