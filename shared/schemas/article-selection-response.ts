import { z } from 'zod';

/**
 * `pipeline/1-selection.yaml` の応答 (記事を作るかの判定と、公式 URL)。
 *
 * provider に JSON Schema として渡し、応答の形を縛る。Claude が JSON の後に説明文と直した JSON を
 * 続けて書き、読み取りに失敗したことがある (omt #409)。
 */
export const ArticleSelectionResponseSchema = z.object({
  should_generate: z.boolean(),
  primary_official_url: z.string().nullable(),
  official_urls: z.array(z.string()),
  reason: z.string(),
});

export type ArticleSelectionResponse = z.infer<typeof ArticleSelectionResponseSchema>;
