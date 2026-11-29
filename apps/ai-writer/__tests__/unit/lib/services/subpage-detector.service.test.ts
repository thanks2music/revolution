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
