/**
 * Layer 2 contract tests for ClaudeVisionService.
 *
 * Verifies the boundary between Anthropic SDK responses and Revolution-side
 * `MenuItem` / `GoodsItem` / `NoveltyItem` typed values, with focus on the
 * Templates v1.2 fields (`hasNovelty`, `noveltyCondition`, `isRandomSale`,
 * `isRandom`, `confidence`) added in Sprint 3 PR-A1.
 */

import type Anthropic from '@anthropic-ai/sdk';

import { createAnthropicClient } from '@/lib/ai/anthropic-client';
import { ClaudeVisionService } from '@/lib/services/vision-api/claude-vision.service';
import type { VisionImage } from '@/lib/types/vision-api';
import { visionUsageOf } from '@/lib/services/vision-api/vision-call-usage';

/** prepareVisionImages の出力を模した 1 枚 (中身は使わない) */
function testImage(source: string, label?: string): VisionImage {
  return { source, url: source, ...(label ? { label } : {}), data: 'aW1n', mimeType: 'image/jpeg' };
}

// 認証 (ID フェデレーション / プロファイル) は anthropic-client.test.ts で固定する。ここでは差し替える
jest.mock('@/lib/ai/anthropic-client', () => ({ createAnthropicClient: jest.fn() }));

const mockedCreateAnthropicClient = createAnthropicClient as unknown as jest.Mock;

interface MockClaudeRawResponse {
  confidence?: number;
  menuItems?: Array<Record<string, unknown>>;
  goodsItems?: Array<Record<string, unknown>>;
  noveltyItems?: Array<Record<string, unknown>>;
  metadata?: Record<string, unknown>;
}

function buildClaudeMessage(raw: MockClaudeRawResponse) {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 500 },
    content: [
      {
        type: 'text',
        text: '```json\n' + JSON.stringify(raw) + '\n```',
      },
    ],
  };
}

describe('ClaudeVisionService — Layer 2 contract (Templates v1.2 fields)', () => {
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
  let service: ClaudeVisionService;
  let mockMessagesCreate: jest.Mock;

  beforeEach(() => {
    // Skip filesystem log writes by pretending production (per service implementation).
    process.env.NODE_ENV = 'production';

    mockMessagesCreate = jest.fn();
    mockedCreateAnthropicClient.mockReturnValue({ messages: { create: mockMessagesCreate } });

    service = new ClaudeVisionService();
  });

  afterEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
  });

  describe('menu category', () => {
    it('preserves hasNovelty=true and noveltyCondition when LLM returns them', async () => {
      mockMessagesCreate.mockResolvedValueOnce(
        buildClaudeMessage({
          confidence: 0.92,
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
      mockMessagesCreate.mockResolvedValueOnce(
        buildClaudeMessage({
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
      mockMessagesCreate.mockResolvedValueOnce(
        buildClaudeMessage({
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
      mockMessagesCreate.mockResolvedValueOnce(
        buildClaudeMessage({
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
      mockMessagesCreate.mockResolvedValueOnce(
        buildClaudeMessage({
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
      mockMessagesCreate.mockResolvedValueOnce(
        buildClaudeMessage({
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
      mockMessagesCreate
        .mockRejectedValueOnce(new Error('network error'))
        .mockResolvedValueOnce(
          buildClaudeMessage({
            confidence: 0.85,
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

      expect(mockMessagesCreate).toHaveBeenCalledTimes(2);
      expect(result.visionExtraction.menuItems).toHaveLength(1);
    });

    it('rethrows wrapped error after exhausting all retries', async () => {
      mockMessagesCreate.mockRejectedValue(new Error('persistent network error'));

      await expect(
        service.extractFromImages({
          images: [testImage('https://example.com/menu.webp')],
          prompt: 'menu prompt',
          category: 'menu',
          maxRetries: 2,
        }),
      ).rejects.toThrow(/Claude Vision API failed after 2 attempts/);

      expect(mockMessagesCreate).toHaveBeenCalledTimes(2);
    });

    it('範囲外の confidence は値なしにして通す (形の崩れで失敗させず、リトライもしない)', async () => {
      // 2026-10-11: 変換を normalizeVisionResponse にまとめ、0〜1 以外の confidence は「値なし」にした
      mockMessagesCreate.mockResolvedValue(
        buildClaudeMessage({
          menuItems: [
            {
              name: 'test',
              hasNovelty: false,
              characterName: [],
              confidence: 999,
            },
          ],
        }),
      );

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/menu.webp')],
        prompt: 'menu prompt',
        category: 'menu',
        maxRetries: 3,
      });

      expect(result.visionExtraction.menuItems[0].confidence).toBeUndefined();
      expect(result.visionExtraction.confidence).toBe(0);
      expect(mockMessagesCreate).toHaveBeenCalledTimes(1);
    });
  });

  // 2026-10-11 Sonnet 5.5 へ移行。temperature は既定値以外だと 400、thinking を省くと effort high で動く
  describe('Sonnet 5.5 のリクエストと応答', () => {
    it('temperature を送らず、adaptive thinking と effort low を送る', async () => {
      mockMessagesCreate.mockResolvedValueOnce(buildClaudeMessage({ menuItems: [] }));

      await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp')],
        prompt: 'extract',
        category: 'menu',
        maxRetries: 1,
      });

      const params = mockMessagesCreate.mock.calls[0][0] as Record<string, unknown>;
      expect(params).not.toHaveProperty('temperature');
      expect(params.thinking).toEqual({ type: 'adaptive' });
      expect((params.output_config as { effort: string }).effort).toBe('low');
      // 思考の分も max_tokens に含まれるため、返答の 4,096 より大きく取る
      expect(params.max_tokens).toBeGreaterThanOrEqual(16_000);
    });

    it.each([
      ['menu', 'menuItems'],
      ['goods', 'goodsItems'],
      ['novelty', 'noveltyItems'],
    ])('%s は生の答えのスキーマで形を縛る (omt #409)', async (category, itemsKey) => {
      mockMessagesCreate.mockResolvedValueOnce(buildClaudeMessage({ [itemsKey]: [] }));

      await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp')],
        prompt: 'extract',
        category: category as 'menu' | 'goods' | 'novelty',
        maxRetries: 1,
      });

      const params = mockMessagesCreate.mock.calls[0][0] as {
        output_config: { effort: string; format: { type: string; schema: { required: string[] } } };
      };
      expect(params.output_config.effort).toBe('low');
      expect(params.output_config.format.type).toBe('json_schema');
      expect(params.output_config.format.schema.required).toEqual([itemsKey, 'metadata']);
    });

    it('見出しのある画像は、見出しの text ブロックを画像の直前に置く', async () => {
      mockMessagesCreate.mockResolvedValueOnce(buildClaudeMessage({ menuItems: [] }));

      await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp', '画像1'), testImage('https://example.com/img2.webp')],
        prompt: 'extract',
        category: 'menu',
        maxRetries: 1,
      });

      const content = (mockMessagesCreate.mock.calls[0][0] as { messages: Array<{ content: Array<{ type: string; text?: string }> }> })
        .messages[0].content;
      expect(content.slice(1).map((block) => block.text ?? block.type)).toEqual(['画像1', 'image', 'image']);
    });

    it('拒否はリトライせず 1 回で諦める (同じ入力で再送しても変わらない)', async () => {
      mockMessagesCreate.mockResolvedValue({
        ...buildClaudeMessage({ menuItems: [] }),
        stop_reason: 'refusal',
        stop_details: { type: 'refusal', category: 'general_harms', explanation: null },
      });

      await expect(
        service.extractFromImages({
          images: [testImage('https://example.com/img1.webp')],
          prompt: 'extract',
          category: 'menu',
          maxRetries: 3,
        }),
      ).rejects.toThrow(/refused the request \(category: general_harms\)/);
      expect(mockMessagesCreate).toHaveBeenCalledTimes(1);
    });

    it('max_tokens での切り詰めもリトライせず 1 回で諦める', async () => {
      mockMessagesCreate.mockResolvedValue({
        ...buildClaudeMessage({ menuItems: [] }),
        stop_reason: 'max_tokens',
      });

      await expect(
        service.extractFromImages({
          images: [testImage('https://example.com/img1.webp')],
          prompt: 'extract',
          category: 'menu',
          maxRetries: 3,
        }),
      ).rejects.toThrow(/truncated/);
      expect(mockMessagesCreate).toHaveBeenCalledTimes(1);
    });

    it('時間切れのときは、SDK のリクエストも中断する (裏で完了して課金されないように)', async () => {
      let receivedSignal: AbortSignal | undefined;
      mockMessagesCreate.mockImplementation((_params: unknown, options?: { signal?: AbortSignal }) => {
        receivedSignal = options?.signal;
        return new Promise(() => {}); // 応答が返らない
      });

      await expect(
        service.extractFromImages({
          images: [testImage('https://example.com/img1.webp')],
          prompt: 'extract',
          category: 'menu',
          maxRetries: 1,
          timeout: 20,
        }),
      ).rejects.toThrow(/timeout after 20ms/);
      expect(receivedSignal?.aborted).toBe(true);
    });

    it('応答の先頭が thinking のブロックでも、text のブロックから結果を読む', async () => {
      const message = buildClaudeMessage({
        menuItems: [{ name: 'コラボドリンク', characterName: [], confidence: 0.9 }],
      });
      mockMessagesCreate.mockResolvedValueOnce({
        ...message,
        content: [{ type: 'thinking', thinking: '', signature: 'sig' }, ...message.content],
      });

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp')],
        prompt: 'extract',
        category: 'menu',
        maxRetries: 1,
      });

      expect(result.visionExtraction.menuItems.map((item) => item.name)).toEqual(['コラボドリンク']);
    });
  });

  describe('答えを使えなかった呼び出しの費用 (請求されるため数える)', () => {
    const ONE_ATTEMPT = { promptTokens: 1000, completionTokens: 500, totalTokens: 1500, cachedTokens: 0, cacheCreationTokens: 0 };
    const callOptions = (maxRetries = 2) => ({
      images: [testImage('https://example.com/menu.webp')],
      prompt: 'menu prompt',
      category: 'menu' as const,
      maxRetries,
    });
    const notJson = () => ({
      ...buildClaudeMessage({}),
      content: [{ type: 'text', text: 'これは JSON ではない' }],
    });

    beforeEach(() => {
      jest.spyOn(service as unknown as { sleep: (ms: number) => Promise<void> }, 'sleep').mockResolvedValue();
    });

    it('切り詰めで終わった呼び出しは、使ったトークンを例外に付ける', async () => {
      mockMessagesCreate.mockResolvedValue({ ...buildClaudeMessage({ menuItems: [] }), stop_reason: 'max_tokens' });

      const error = await service.extractFromImages(callOptions()).catch((e: unknown) => e);

      expect(visionUsageOf(error)).toEqual(ONE_ATTEMPT);
    });

    it('JSON でない答えでやり直した回のトークンも、成功した回に足す', async () => {
      mockMessagesCreate
        .mockResolvedValueOnce(notJson())
        .mockResolvedValueOnce(buildClaudeMessage({ menuItems: [{ name: 'コラボドリンク', confidence: 0.9 }] }));

      const result = await service.extractFromImages(callOptions());

      expect(result.visionExtraction.metadata?.tokensUsed).toEqual({
        promptTokens: 2000,
        completionTokens: 1000,
        totalTokens: 3000,
        cachedTokens: 0,
        cacheCreationTokens: 0,
      });
    });

    it('すべての回が失敗したら、全部の回のトークンを最後の例外に付ける', async () => {
      mockMessagesCreate.mockResolvedValue(notJson());

      const error = await service.extractFromImages(callOptions()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(Error);
      expect(visionUsageOf(error)).toEqual({
        promptTokens: 2000,
        completionTokens: 1000,
        totalTokens: 3000,
        cachedTokens: 0,
        cacheCreationTokens: 0,
      });
    });

    it('答えが来る前に失敗した呼び出しには、トークンを付けない', async () => {
      mockMessagesCreate.mockRejectedValue(new Error('503 Service Unavailable'));

      const error = await service.extractFromImages(callOptions()).catch((e: unknown) => e);

      expect(visionUsageOf(error)).toBeUndefined();
    });
  });

  describe('prompt cache (request shape)', () => {
    it('places text prompt as content[0] with cache_control 5m TTL', async () => {
      mockMessagesCreate.mockResolvedValueOnce(
        buildClaudeMessage({
          menuItems: [
            { name: 'test', characterName: [], confidence: 0.9 },
          ],
        }),
      );

      await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp')],
        prompt: 'extract menu',
        category: 'menu',
        maxRetries: 1,
      });

      const callArgs = mockMessagesCreate.mock.calls[0][0] as {
        messages: Array<{ content: Array<Record<string, unknown>> }>;
      };
      const content = callArgs.messages[0].content;
      expect(content[0]).toMatchObject({
        type: 'text',
        text: 'extract menu',
        cache_control: { type: 'ephemeral', ttl: '5m' },
      });
    });

    it('places images after the text prompt (text-first ordering)', async () => {
      mockMessagesCreate.mockResolvedValueOnce(
        buildClaudeMessage({
          menuItems: [],
        }),
      );

      await service.extractFromImages({
        images: [
          { source: 'https://example.com/img1.webp', data: 'aW1nMQ==', mimeType: 'image/jpeg' },
          { source: 'https://example.com/img2.webp', data: 'aW1nMg==', mimeType: 'image/jpeg' },
        ],
        prompt: 'extract',
        category: 'menu',
        maxRetries: 1,
      });

      const content = (mockMessagesCreate.mock.calls[0][0] as {
        messages: Array<{ content: Array<Record<string, unknown>> }>;
      }).messages[0].content;
      expect(content).toHaveLength(3);
      expect(content[0].type).toBe('text');
      // 画像は prepareVisionImages が用意した base64 をそのまま送る (URL は渡さない)
      expect(content[1]).toMatchObject({
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: 'aW1nMQ==' },
      });
      expect(content[2]).toMatchObject({
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: 'aW1nMg==' },
      });
    });

    it('handles null cache token usage without throwing', async () => {
      // Anthropic responses may return null for cache token fields when no
      // cache activity occurred. The service must treat this as 0 to avoid
      // NaN / type errors in downstream cost calculation.
      mockMessagesCreate.mockResolvedValueOnce({
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-5',
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: {
          input_tokens: 1000,
          output_tokens: 500,
          cache_creation_input_tokens: null,
          cache_read_input_tokens: null,
        },
        content: [
          {
            type: 'text',
            text:
              '```json\n' +
              JSON.stringify({
                menuItems: [{ name: 'x', characterName: [], confidence: 0.8 }],
              }) +
              '\n```',
          },
        ],
      });

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp')],
        prompt: 'extract',
        category: 'menu',
        maxRetries: 1,
      });

      expect(result.visionExtraction.menuItems).toHaveLength(1);
    });

    it('propagates cache tokens into metadata.tokensUsed for upstream cost tracking', async () => {
      mockMessagesCreate.mockResolvedValueOnce({
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-5',
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: {
          input_tokens: 1500,
          output_tokens: 300,
          cache_creation_input_tokens: 200,
          cache_read_input_tokens: 800,
        },
        content: [
          {
            type: 'text',
            text:
              '```json\n' +
              JSON.stringify({
                menuItems: [{ name: 'x', characterName: [], confidence: 0.7 }],
              }) +
              '\n```',
          },
        ],
      });

      const result = await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp')],
        prompt: 'extract',
        category: 'menu',
        maxRetries: 1,
      });

      const tokensUsed = result.visionExtraction.metadata?.tokensUsed;
      expect(tokensUsed).toBeDefined();
      expect(tokensUsed?.promptTokens).toBe(1500);
      expect(tokensUsed?.completionTokens).toBe(300);
      // totalTokens follows Anthropic's spec: input + output + cache_creation + cache_read
      expect(tokensUsed?.totalTokens).toBe(1500 + 300 + 200 + 800);
      expect(tokensUsed?.cacheCreationTokens).toBe(200);
      expect(tokensUsed?.cachedTokens).toBe(800);
    });

    it('propagates cache_read_input_tokens to cost calculation', async () => {
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

      mockMessagesCreate.mockResolvedValueOnce({
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-5',
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          cache_creation_input_tokens: 0,
          // 1M cache-read tokens × claude-sonnet-5-5 cachedInputPer1M ($0.10/M) = $0.10
          cache_read_input_tokens: 1_000_000,
        },
        content: [
          {
            type: 'text',
            text:
              '```json\n' +
              JSON.stringify({
                menuItems: [{ name: 'x', characterName: [], confidence: 0.7 }],
              }) +
              '\n```',
          },
        ],
      });

      await service.extractFromImages({
        images: [testImage('https://example.com/img1.webp')],
        prompt: 'extract',
        category: 'menu',
        maxRetries: 1,
      });

      const costLog = logSpy.mock.calls
        .map((args) => args.map(String).join(' '))
        .find((line) => line.includes('💰 Cost:'));

      expect(costLog).toBeDefined();
      // 1M cache_read tokens × $0.10/M = $0.1000 in formatCost output
      expect(costLog).toMatch(/\$0\.1000/);

      logSpy.mockRestore();
    });
  });

  // 2026-10-11 に API キー (Vision 専用キーを含む) を廃止し、認証は createAnthropicClient に一本化した
  describe('クライアントの作り方', () => {
    it('API キーを読まず、createAnthropicClient のクライアントを使う', () => {
      mockedCreateAnthropicClient.mockClear();

      new ClaudeVisionService();

      expect(mockedCreateAnthropicClient).toHaveBeenCalledTimes(1);
    });

    it('config.client を渡したら、それを使う (createAnthropicClient を呼ばない)', async () => {
      mockedCreateAnthropicClient.mockClear();
      const create = jest.fn().mockResolvedValue(buildClaudeMessage({ menuItems: [] }));

      const injected = new ClaudeVisionService({
        client: { messages: { create } } as unknown as Anthropic,
      });
      await injected.extractFromImages({
        images: [testImage('https://example.com/img1.webp')],
        prompt: 'extract',
        category: 'menu',
        maxRetries: 1,
      });

      expect(mockedCreateAnthropicClient).not.toHaveBeenCalled();
      expect(create).toHaveBeenCalledTimes(1);
    });
  });
});
