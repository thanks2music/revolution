import { z } from 'zod';

/**
 * RSS の記事から作品名・店舗名・イベントの種類を取り出す応答 (`AiProvider.extractFromRss`)。
 *
 * Claude には structured outputs のスキーマとして渡し、応答の形を縛る (omt #409)。
 */
export const RssExtractionResponseSchema = z.object({
  workTitle: z.string(),
  storeName: z.string(),
  eventTypeName: z.string(),
});

export type RssExtractionResponse = z.infer<typeof RssExtractionResponseSchema>;
