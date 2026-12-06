/**
 * Layer 2 contract tests for OpenAiVisionService.
 *
 * Verifies the boundary between OpenAI SDK responses and Revolution-side
 * `MenuItem` / `GoodsItem` / `NoveltyItem` typed values, with focus on the
 * Templates v1.2 fields (`hasNovelty`, `noveltyCondition`, `isRandomSale`,
 * `isRandom`, `confidence`) added in Sprint 3 PR-A1.
 */

import OpenAI from 'openai';
import { OpenAiVisionService } from '@/lib/services/vision-api/openai-vision.service';
import type { VisionImage } from '@/lib/types/vision-api';

/** prepareVisionImages の出力を模した 1 枚 (中身は使わない) */
function testImage(source: string, label?: string): VisionImage {
  return { source, url: source, ...(label ? { label } : {}), data: 'aW1n', mimeType: 'image/jpeg' };
}

jest.mock('openai');

const MockedOpenAI = OpenAI as unknown as jest.MockedClass<typeof OpenAI>;

interface MockOpenAiRawResponse {
  menuItems?: Array<Record<string, unknown>>;
  goodsItems?: Array<Record<string, unknown>>;
  noveltyItems?: Array<Record<string, unknown>>;
  metadata?: Record<string, unknown>;
}

function buildOpenAiCompletion(raw: MockOpenAiRawResponse) {
  return {
    id: 'chatcmpl_test',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'gpt-4o-mini',
    usage: { prompt_tokens: 800, completion_tokens: 400, total_tokens: 1200 },
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: {
          role: 'assistant',
          content: JSON.stringify(raw),
        },
      },
    ],
  };
}

describe('OpenAiVisionService — Layer 2 contract (Templates v1.2 fields)', () => {
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
  const ORIGINAL_API_KEY = process.env.OPENAI_API_KEY;
  let service: OpenAiVisionService;
  let mockChatCompletionsCreate: jest.Mock;

  beforeEach(() => {
    // Skip filesystem log writes by pretending production (per service implementation).
    process.env.NODE_ENV = 'production';
    process.env.OPENAI_API_KEY = 'sk-test-key';

    mockChatCompletionsCreate = jest.fn();
    MockedOpenAI.mockImplementation(
      () =>
        ({
          chat: {
            completions: { create: mockChatCompletionsCreate },
          },
        }) as unknown as OpenAI,
    );

    service = new OpenAiVisionService();
  });

  afterEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    if (ORIGINAL_API_KEY === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = ORIGINAL_API_KEY;
    }
  });

  describe('menu category', () => {
    it('preserves hasNovelty=true and noveltyCondition when LLM returns them', async () => {
      mockChatCompletionsCreate.mockResolvedValueOnce(
        buildOpenAiCompletion({
          menuItems: [
            {
              name: '五条悟のパフェ',
              price: 1200,
              characterName: ['五条悟'],
              hasNovelty: true,
              noveltyCondition: 'メニュー1品注文につき1枚ランダム配布',
              confidence: 0.95,
            },
          ],
        }),
      );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/menu.webp')],
        prompt: 'menu prompt',
        category: 'menu',
        maxRetries: 1,
      });

      const item = result.visionExtraction.menuItems[0];
      expect(item.hasNovelty).toBe(true);
      expect(item.noveltyCondition).toBe(
        'メニュー1品注文につき1枚ランダム配布',
      );
      expect(item.characterName).toEqual(['五条悟']);
    });

    it('defaults hasNovelty to false when LLM omits it (Templates v1.2 contract)', async () => {
      mockChatCompletionsCreate.mockResolvedValueOnce(
        buildOpenAiCompletion({
          menuItems: [
            {
              name: 'コラボドリンク',
              price: 800,
              characterName: [],
              confidence: 0.88,
            },
          ],
        }),
      );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/menu.webp')],
        prompt: 'menu prompt',
        category: 'menu',
        maxRetries: 1,
      });

      const item = result.visionExtraction.menuItems[0];
      expect(item.hasNovelty).toBe(false);
      expect(item.noveltyCondition).toBeUndefined();
    });
  });

  describe('goods category', () => {
    it('preserves isRandomSale=true and confidence when LLM returns them', async () => {
      mockChatCompletionsCreate.mockResolvedValueOnce(
        buildOpenAiCompletion({
          goodsItems: [
            {
              name: 'アクリルスタンド',
              price: 800,
              variantCount: 6,
              characterName: ['五条悟'],
              isRandomSale: true,
              confidence: 0.9,
            },
          ],
        }),
      );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/goods.webp')],
        prompt: 'goods prompt',
        category: 'goods',
        maxRetries: 1,
      });

      const item = result.visionExtraction.goodsItems[0];
      expect(item.isRandomSale).toBe(true);
      expect(item.confidence).toBeCloseTo(0.9);
      expect(item.variantCount).toBe(6);
    });

    it('defaults isRandomSale to false when LLM omits it (Templates v1.2 contract)', async () => {
      mockChatCompletionsCreate.mockResolvedValueOnce(
        buildOpenAiCompletion({
          goodsItems: [
            {
              name: 'ロゴ入りトートバッグ',
              price: 2500,
              characterName: [],
            },
          ],
        }),
      );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/goods.webp')],
        prompt: 'goods prompt',
        category: 'goods',
        maxRetries: 1,
      });

      const item = result.visionExtraction.goodsItems[0];
      expect(item.isRandomSale).toBe(false);
      expect(item.confidence).toBeUndefined();
    });
  });

  describe('novelty category', () => {
    it('preserves isRandom=true and confidence when LLM returns them', async () => {
      mockChatCompletionsCreate.mockResolvedValueOnce(
        buildOpenAiCompletion({
          noveltyItems: [
            {
              name: '描き下ろしイラストカード',
              condition: 'メニュー1品注文につき1枚ランダム配布',
              variantCount: 5,
              characterName: ['五条悟', '虎杖悠仁'],
              isRandom: true,
              confidence: 0.92,
            },
          ],
        }),
      );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/novelty.webp')],
        prompt: 'novelty prompt',
        category: 'novelty',
        maxRetries: 1,
      });

      const item = result.visionExtraction.noveltyItems[0];
      expect(item.isRandom).toBe(true);
      expect(item.confidence).toBeCloseTo(0.92);
      expect(item.variantCount).toBe(5);
      expect(item.characterName).toEqual(['五条悟', '虎杖悠仁']);
    });

    it('defaults isRandom to false when LLM omits it (Templates v1.2 contract)', async () => {
      mockChatCompletionsCreate.mockResolvedValueOnce(
        buildOpenAiCompletion({
          noveltyItems: [
            {
              name: 'オリジナルコースター',
              condition: '3,000円以上お買い上げで1枚プレゼント',
              characterName: [],
            },
          ],
        }),
      );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/novelty.webp')],
        prompt: 'novelty prompt',
        category: 'novelty',
        maxRetries: 1,
      });

      const item = result.visionExtraction.noveltyItems[0];
      expect(item.isRandom).toBe(false);
      expect(item.confidence).toBeUndefined();
    });
  });

  describe('error handling and retry', () => {
    it('retries on transient error and succeeds on second attempt', async () => {
      mockChatCompletionsCreate
        .mockRejectedValueOnce(new Error('network error'))
        .mockResolvedValueOnce(
          buildOpenAiCompletion({
            menuItems: [
              {
                name: 'コラボドリンク',
                price: 800,
                characterName: ['テストキャラ'],
                confidence: 0.85,
              },
            ],
          }),
        );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/menu.webp')],
        prompt: 'menu prompt',
        category: 'menu',
        maxRetries: 2,
      });

      expect(mockChatCompletionsCreate).toHaveBeenCalledTimes(2);
      expect(result.visionExtraction.menuItems).toHaveLength(1);
    });

    it('rethrows original error after exhausting all retries (preserves message)', async () => {
      // OpenAI service は wrap せず `throw lastError` で原因 error を直接 rethrow するため
      // (openai-vision.service.ts:292-294)、元のメッセージで判定する
      mockChatCompletionsCreate.mockRejectedValue(new Error('persistent network error'));

      await expect(
        service.extractFromImages({
          images: [testImage('https://example.com/menu.webp')],
          prompt: 'menu prompt',
          category: 'menu',
          maxRetries: 2,
        }),
      ).rejects.toThrow(/persistent network error/);

      expect(mockChatCompletionsCreate).toHaveBeenCalledTimes(2);
    });

    it('name の無い品目は捨てて通す (形の崩れで失敗させず、リトライもしない)', async () => {
      // 2026-10-11: 変換を normalizeVisionResponse にまとめ、name の無い品目は捨てるようにした
      mockChatCompletionsCreate.mockResolvedValue(
        buildOpenAiCompletion({
          menuItems: [{ price: 800 }],
        }),
      );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/menu.webp')],
        prompt: 'menu prompt',
        category: 'menu',
        maxRetries: 3,
      });

      expect(result.visionExtraction.menuItems).toEqual([]);
      expect(mockChatCompletionsCreate).toHaveBeenCalledTimes(1);
    });
  });

  describe('image labels', () => {
    it('見出しのある画像は、見出しの text を画像の直前に置く', async () => {
      mockChatCompletionsCreate.mockResolvedValue(buildOpenAiCompletion({ menuItems: [] }));

      await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp', '画像1'), testImage('https://example.com/img2.webp')],
        prompt: 'menu prompt',
        category: 'menu',
        maxRetries: 1,
      });

      const content = (mockChatCompletionsCreate.mock.calls[0][0] as {
        messages: Array<{ content: Array<{ type: string; text?: string }> }>;
      }).messages.find((message) => Array.isArray(message.content))!.content;
      expect(content.map((part) => part.text ?? part.type)).toEqual(['menu prompt', '画像1', 'image_url', 'image_url']);
    });
  });
});
