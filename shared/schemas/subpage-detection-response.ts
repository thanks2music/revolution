import { z } from 'zod';

/**
 * 下層ページの判定の応答 (`config/store-url-patterns.yaml` の AI の判定)。
 *
 * provider に JSON Schema として渡し、応答の形を縛る (omt #409)。
 */
export const SubpageDetectionResponseSchema = z.object({
  /** 該当する URL。入力のリンクの中から選ぶ */
  matched_urls: z.array(z.string()),
  /** 判断の理由 (デバッグ用) */
  _reasoning: z.string(),
});

export type SubpageDetectionResponse = z.infer<typeof SubpageDetectionResponseSchema>;
