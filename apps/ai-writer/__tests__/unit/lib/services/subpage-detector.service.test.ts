/**
 * Layer 2: 下層ページの AI の判定が、応答の形をスキーマで縛ること (omt #409)。
 */

import { SubpageDetectorService } from '@/lib/services/subpage-detector.service';
import type { AiProvider } from '@/lib/ai/providers/ai-provider.interface';
import type { ConfigLoaderService } from '@/lib/services/config-loader.service';

type DetectByAi = (
  category: string,
  links: string[],
  promptTemplate: string
) => Promise<{ urls: string[] }>;

function buildService(content: string) {
  const sendMessage = jest.fn(async () => ({ content, model: 'claude' }));
  const service = new SubpageDetectorService(
    {} as ConfigLoaderService,
    { sendMessage } as unknown as AiProvider
  );
  const detectByAi = (service as unknown as { detectByAi: DetectByAi }).detectByAi.bind(service);
  return { sendMessage, detectByAi };
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('SubpageDetectorService の AI の判定', () => {
  const links = ['https://example.com/menu', 'https://example.com/goods'];

  it('matched_urls と _reasoning のスキーマを渡す', async () => {
    const { sendMessage, detectByAi } = buildService(
      JSON.stringify({ matched_urls: ['https://example.com/menu'], _reasoning: 'menu' })
    );

    await detectByAi('menu', links, '{category} {url_list}');

    const options = (sendMessage.mock.calls[0] as unknown[])[1] as {
      responseSchema: { name: string; schema: { required: string[] } };
    };
    expect(options.responseSchema.name).toBe('SubpageDetectionResponse');
    expect(options.responseSchema.schema.required).toEqual(['matched_urls', '_reasoning']);
  });

  it('入力のリンクに無い URL は捨てる (従来どおり)', async () => {
    const { detectByAi } = buildService(
      JSON.stringify({ matched_urls: ['https://example.com/menu', 'https://other.example/x'], _reasoning: '' })
    );

    const result = await detectByAi('menu', links, '{category} {url_list}');

    expect(result.urls).toEqual(['https://example.com/menu']);
  });
});

describe('SubpageDetectorService.detectSubpages の AI に渡すリンク', () => {
  function buildDetector() {
    const sendMessage = jest.fn(async () => ({ content: JSON.stringify({ matched_urls: [], _reasoning: '' }), model: 'm' }));
    const configLoader = {
      loadStoreUrlPatterns: async () => ({
        stores: {},
        default_patterns: {
          menu: { keywords: ['menu', 'food'] },
          novelty: { keywords: ['novelty', 'campaign'] },
          goods: { keywords: ['goods', 'item'] },
        },
        ai_fallback: { enabled: true, prompt_template: '{category}\n{url_list}' },
      }),
      resolveStoreSlug: async () => null,
    } as unknown as ConfigLoaderService;
    const service = new SubpageDetectorService(configLoader, { sendMessage } as unknown as AiProvider);
    return { sendMessage, service };
  }
  const TOP = 'https://www.example.com/collabo/work-a3';

  it('トップと同じフォルダに並ぶ別のページ (別のイベント) とその下のページは AI に渡さない', async () => {
    const { sendMessage, service } = buildDetector();

    const result = await service.detectSubpages(TOP, '店', [
      'https://www.example.com/collabo/work-a-sea',
      'https://www.example.com/collabo/work-a-sea/item',
      'https://www.example.com/shop/store-1/',
    ]);

    expect(result.isTopPageOnly).toBe(true);
    expect(sendMessage).toHaveBeenCalled();
    for (const call of sendMessage.mock.calls as unknown as Array<[string]>) {
      expect(call[0]).not.toContain('work-a-sea');
      expect(call[0]).toContain('store-1');
    }
  });

  it('並びのページしか無ければ AI を呼ばない', async () => {
    const { sendMessage, service } = buildDetector();

    await service.detectSubpages(TOP, '店', ['https://www.example.com/collabo/work-a-sea']);

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('並びのページの下のページは、キーワードに当たっても使わない', async () => {
    const { service } = buildDetector();

    const result = await service.detectSubpages(TOP, '店', ['https://www.example.com/collabo/work-a-sea/item']);

    expect(result.categoryUrls.goods ?? []).toEqual([]);
  });

  it('キーワードの判定には並びのページも使う', async () => {
    const { sendMessage, service } = buildDetector();

    const result = await service.detectSubpages(TOP, '店', ['https://www.example.com/collabo/work-a3-menu']);

    expect(result.categoryUrls.menu).toEqual(['https://www.example.com/collabo/work-a3-menu']);
    expect(result.detectionMethods.menu).toBe('keyword');
    for (const call of sendMessage.mock.calls as unknown as Array<[string]>) {
      expect(call[0]).not.toContain('work-a3-menu');
    }
  });
});
