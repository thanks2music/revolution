/**
 * Layer 2 contract tests for `callVisionApiForAllCategories`.
 *
 * Verifies parallel orchestration of the Vision API across categories using a
 * mocked `IVisionApiService`, including per-category failure isolation,
 * empty-image skip behavior, and option pass-through.
 */

import {
  callVisionApiForAllCategories,
  type MultiCategoryImageMap,
  type MultiCategoryVisionOptions,
} from '@/lib/services/vision-api/multi-category-vision.service';
import { withVisionUsage } from '@/lib/services/vision-api/vision-call-usage';
import type {
  IVisionApiService,
  VisionApiCallOptions,
  VisionApiTemplate,
  VisionExtractionResult,
  VisionProvider,
  TokenCalculationResult,
} from '@/lib/types/vision-api';

/** 画像の取得・分割を差し替える (ネットワークに出ない)。URL 1 つを 1 片にする */
const prepareImages: NonNullable<MultiCategoryVisionOptions['prepareImages']> = async (urls) =>
  urls.map((source) => ({ source, url: source, data: 'aW1n', mimeType: 'image/jpeg' }));

function buildTemplate(): VisionApiTemplate {
  return {
    prompts: {
      menu_extraction: { description: 'menu', content: 'MENU' },
      goods_extraction: { description: 'goods', content: 'GOODS' },
      novelty_extraction: { description: 'novelty', content: 'NOVELTY' },
    },
  } as unknown as VisionApiTemplate;
}

function buildResult(
  category: 'menu' | 'goods' | 'novelty',
): VisionExtractionResult {
  const tagItem = (kind: string) => ({
    name: `${category}-${kind}`,
    characterName: [],
  });
  return {
    visionExtraction: {
      confidence: 0.9,
      provider: 'openai',
      timestamp: '2026-05-06T00:00:00.000Z',
      menuItems:
        category === 'menu'
          ? [{ ...tagItem('item'), hasNovelty: false }]
          : [],
      goodsItems:
        category === 'goods'
          ? [{ ...tagItem('item'), isRandomSale: false }]
          : [],
      noveltyItems:
        category === 'novelty'
          ? [{ ...tagItem('item'), isRandom: false }]
          : [],
      metadata: {
        hasComingSoonNotice: false,
        totalImagesAnalyzed: 1,
      },
    },
  };
}

interface FakeServiceCall {
  imageSources: string[];
  labels: Array<string | undefined>;
  category: VisionApiCallOptions['category'];
  prompt: string;
  maxRetries?: number;
  timeout?: number;
}

interface FakeServiceOptions {
  /** Per-category result/error override. Default = success returning buildResult(category). */
  responses?: Partial<
    Record<
      'menu' | 'goods' | 'novelty',
      { kind: 'success'; result?: VisionExtractionResult } | { kind: 'failure'; error: Error }
    >
  >;
}

class FakeVisionService implements IVisionApiService {
  public calls: FakeServiceCall[] = [];

  constructor(private readonly options: FakeServiceOptions = {}) {}

  async extractFromImages(
    options: VisionApiCallOptions,
  ): Promise<VisionExtractionResult> {
    this.calls.push({
      imageSources: options.images.map((image) => image.source),
      labels: options.images.map((image) => image.label),
      category: options.category,
      prompt: options.prompt,
      maxRetries: options.maxRetries,
      timeout: options.timeout,
    });
    const override = this.options.responses?.[options.category];
    if (override?.kind === 'failure') {
      throw override.error;
    }
    return override?.result ?? buildResult(options.category);
  }

  getProviderName(): VisionProvider {
    return 'openai';
  }

  getModelName(): string {
    return 'gpt-4o-mini';
  }

  async calculateTokens(): Promise<TokenCalculationResult> {
    return {
      provider: 'openai',
      totalTokens: 0,
      breakdown: { imageTokens: 0, promptTokens: 0 },
      estimatedCost: 0,
    };
  }
}

const TRIPLE_IMAGES: MultiCategoryImageMap = {
  menu: ['https://example.com/menu.webp'],
  goods: ['https://example.com/goods.webp'],
  novelty: ['https://example.com/novelty.webp'],
};

describe('callVisionApiForAllCategories', () => {
  it('calls all three categories in parallel and merges successful results', async () => {
    const service = new FakeVisionService();

    const { result, perCategory } = await callVisionApiForAllCategories(
      service,
      buildTemplate(),
      TRIPLE_IMAGES, { prepareImages });

    expect(service.calls).toHaveLength(3);
    expect(perCategory.menu.ok).toBe(true);
    expect(perCategory.goods.ok).toBe(true);
    expect(perCategory.novelty.ok).toBe(true);
    expect(result.visionExtraction.menuItems).toHaveLength(1);
    expect(result.visionExtraction.goodsItems).toHaveLength(1);
    expect(result.visionExtraction.noveltyItems).toHaveLength(1);
  });

  it('isolates per-category failures (menu fails, goods/novelty succeed)', async () => {
    const service = new FakeVisionService({
      responses: {
        menu: { kind: 'failure', error: new Error('menu API timeout') },
      },
    });

    const { result, perCategory } = await callVisionApiForAllCategories(
      service,
      buildTemplate(),
      TRIPLE_IMAGES, { prepareImages });

    expect(perCategory.menu.ok).toBe(false);
    expect(perCategory.menu.error).toBe('menu API timeout');
    expect(perCategory.goods.ok).toBe(true);
    expect(perCategory.novelty.ok).toBe(true);

    // Merged result excludes menu, includes goods + novelty
    expect(result.visionExtraction.menuItems).toEqual([]);
    expect(result.visionExtraction.goodsItems).toHaveLength(1);
    expect(result.visionExtraction.noveltyItems).toHaveLength(1);
  });

  it('reports all failures and returns the empty merged result when every category fails', async () => {
    const service = new FakeVisionService({
      responses: {
        menu: { kind: 'failure', error: new Error('menu fail') },
        goods: { kind: 'failure', error: new Error('goods fail') },
        novelty: { kind: 'failure', error: new Error('novelty fail') },
      },
    });

    const { result, perCategory } = await callVisionApiForAllCategories(
      service,
      buildTemplate(),
      TRIPLE_IMAGES, { prepareImages });

    expect(perCategory.menu.error).toBe('menu fail');
    expect(perCategory.goods.error).toBe('goods fail');
    expect(perCategory.novelty.error).toBe('novelty fail');
    expect(result.visionExtraction.menuItems).toEqual([]);
    expect(result.visionExtraction.goodsItems).toEqual([]);
    expect(result.visionExtraction.noveltyItems).toEqual([]);
    // 品目が 0 なら確信度は 0 (レベル A にしない)。provider は失敗しても実際の値
    expect(result.visionExtraction.confidence).toBe(0);
    expect(result.visionExtraction.provider).toBe(service.getProviderName());
  });

  it('skips API calls for categories with empty image arrays', async () => {
    const service = new FakeVisionService();
    const onlyMenu: MultiCategoryImageMap = {
      menu: ['https://example.com/menu.webp'],
      goods: [],
      novelty: [],
    };

    const { result, perCategory } = await callVisionApiForAllCategories(
      service,
      buildTemplate(),
      onlyMenu, { prepareImages });

    expect(service.calls).toHaveLength(1);
    expect(service.calls[0].category).toBe('menu');
    expect(perCategory.menu).toEqual({ ok: true });
    expect(perCategory.goods).toEqual({ ok: true, skipped: 'no images' });
    expect(perCategory.novelty).toEqual({ ok: true, skipped: 'no images' });
    expect(result.visionExtraction.menuItems).toHaveLength(1);
    expect(result.visionExtraction.goodsItems).toEqual([]);
    expect(result.visionExtraction.noveltyItems).toEqual([]);
  });

  it('makes zero API calls and returns the empty merged result when all categories are empty', async () => {
    const service = new FakeVisionService();

    const { result, perCategory } = await callVisionApiForAllCategories(
      service,
      buildTemplate(),
      { menu: [], goods: [], novelty: [] }, { prepareImages });

    expect(service.calls).toHaveLength(0);
    expect(perCategory.menu.skipped).toBe('no images');
    expect(perCategory.goods.skipped).toBe('no images');
    expect(perCategory.novelty.skipped).toBe('no images');
    expect(result.visionExtraction.menuItems).toEqual([]);
    expect(result.visionExtraction.confidence).toBe(0);
  });

  it('discards only the category that made items from a Coming Soon image', async () => {
    const comingSoon = buildResult('novelty');
    comingSoon.visionExtraction.metadata = { hasComingSoonNotice: true, totalImagesAnalyzed: 1 };
    const service = new FakeVisionService({
      responses: { novelty: { kind: 'success', result: comingSoon } },
    });

    const { result, perCategory } = await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, { prepareImages });

    expect(perCategory.novelty.discarded).toContain('Coming Soon');
    expect(perCategory.menu).toEqual({ ok: true });
    expect(result.visionExtraction.noveltyItems).toEqual([]);
    expect(result.visionExtraction.menuItems.length).toBeGreaterThan(0);
    expect(result.visionExtraction.goodsItems.length).toBeGreaterThan(0);
  });

  it('records every call that returned, with its usage and images, including a discarded one (its cost was paid)', async () => {
    const usage = { promptTokens: 1200, completionTokens: 80, totalTokens: 1280 };
    const withUsage = (category: 'menu' | 'goods' | 'novelty', comingSoon = false) => {
      const result = buildResult(category);
      result.visionExtraction.metadata = { hasComingSoonNotice: comingSoon, totalImagesAnalyzed: 1, tokensUsed: usage };
      return result;
    };
    const service = new FakeVisionService({
      responses: {
        menu: { kind: 'success', result: withUsage('menu') },
        goods: { kind: 'failure', error: new Error('timeout') },
        novelty: { kind: 'success', result: withUsage('novelty', true) },
      },
    });
    // menu has two images, one of which the fake splits into two parts
    const images = { ...TRIPLE_IMAGES, menu: ['https://example.com/m1.webp', 'https://example.com/m2.webp'] };
    const split: NonNullable<MultiCategoryVisionOptions['prepareImages']> = async (urls) =>
      (await prepareImages(urls)).flatMap((image) => (image.source.endsWith('m2.webp') ? [image, image] : [image]));

    const { calls, perCategory } = await callVisionApiForAllCategories(service, buildTemplate(), images, { prepareImages: split });

    expect(perCategory.novelty.discarded).toBeDefined();
    expect(calls).toEqual([
      { category: 'menu', usage, imageCount: 2, partCount: 3 },
      { category: 'novelty', usage, imageCount: 1, partCount: 1 },
    ]);
  });

  it('counts a failed call when its provider said what it spent, and leaves out one that did not', async () => {
    const spent = { promptTokens: 2200, completionTokens: 4000, totalTokens: 6200 };
    const service = new FakeVisionService({
      responses: {
        menu: { kind: 'failure', error: withVisionUsage(new Error('truncated'), spent) },
        goods: { kind: 'failure', error: new Error('network down') },
      },
    });

    const { calls, perCategory } = await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, {
      prepareImages,
      categories: ['menu', 'goods'],
    });

    expect(perCategory.menu).toEqual({ ok: false, error: 'truncated' });
    expect(perCategory.goods).toEqual({ ok: false, error: 'network down' });
    expect(calls).toEqual([{ category: 'menu', usage: spent, imageCount: 1, partCount: 1 }]);
  });

  it('reports a call that threw without a reason as failed, not as a success', async () => {
    const service = new FakeVisionService({ responses: { menu: { kind: 'failure', error: undefined } } });

    const { perCategory, calls } = await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, {
      prepareImages,
      categories: ['menu'],
    });

    expect(perCategory.menu.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it('records a call without usage when the provider reported none', async () => {
    const service = new FakeVisionService();
    const { calls } = await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, {
      prepareImages,
      categories: ['goods'],
    });
    expect(calls).toEqual([{ category: 'goods', imageCount: 1, partCount: 1 }]);
  });

  it('calls only the categories passed in options.categories', async () => {
    const service = new FakeVisionService();

    const { perCategory } = await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, {
      prepareImages,
      categories: ['novelty'],
    });

    expect(service.calls.map((c) => c.category)).toEqual(['novelty']);
    expect(perCategory.menu).toEqual({ ok: true, skipped: 'not needed' });
    expect(perCategory.goods).toEqual({ ok: true, skipped: 'not needed' });
    expect(perCategory.novelty).toEqual({ ok: true });
  });

  it('passes the prepared images (slices) to the service, and skips a category whose images could not be fetched', async () => {
    const service = new FakeVisionService();
    const sliceOrNothing: MultiCategoryVisionOptions['prepareImages'] = async (urls) =>
      urls[0].includes('menu')
        ? [1, 2].map((n) => ({ source: `${urls[0]}#slice=${n}/2`, url: urls[0], data: 'aW1n', mimeType: 'image/jpeg' }))
        : [];

    const { perCategory } = await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, {
      prepareImages: sliceOrNothing,
    });

    expect(service.calls).toHaveLength(1);
    expect(service.calls[0].imageSources).toEqual([
      'https://example.com/menu.webp#slice=1/2',
      'https://example.com/menu.webp#slice=2/2',
    ]);
    expect(perCategory.goods).toEqual({ ok: true, skipped: 'images could not be fetched' });
    expect(perCategory.novelty).toEqual({ ok: true, skipped: 'images could not be fetched' });
  });

  it('prepares the images one category at a time (decoding tall images in parallel would use too much memory), and a failed preparation does not stop the next one', async () => {
    const service = new FakeVisionService();
    let running = 0;
    let maxRunning = 0;
    const order: string[] = [];
    const slowPrepare: MultiCategoryVisionOptions['prepareImages'] = async (urls) => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      order.push(urls[0]);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      if (urls[0].includes('goods')) throw new Error('fetch failed');
      return urls.map((source) => ({ source, url: source, data: 'aW1n', mimeType: 'image/jpeg' }));
    };

    const { perCategory } = await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, {
      prepareImages: slowPrepare,
    });

    expect(maxRunning).toBe(1);
    expect(order).toHaveLength(3);
    expect(perCategory.goods).toEqual({ ok: false, error: 'fetch failed' });
    expect(service.calls.map((c) => c.category).sort()).toEqual(['menu', 'novelty']);
  });

  describe('image labels (Templates image_label)', () => {
    const A = 'https://example.com/a.webp';
    const B = 'https://example.com/b.webp';
    const C = 'https://example.com/c.webp';
    const labelledTemplate = () => ({ ...buildTemplate(), image_label: '画像{{番号}}' }) as VisionApiTemplate;
    /** A だけ 2 片に切り分ける */
    const sliceA: MultiCategoryVisionOptions['prepareImages'] = async (urls) =>
      urls.flatMap((url) =>
        url === A
          ? [1, 2].map((n) => ({ source: `${A}#slice=${n}/2`, url: A, data: 'aW1n', mimeType: 'image/jpeg' as const }))
          : [{ source: url, url, data: 'aW1n', mimeType: 'image/jpeg' as const }],
      );
    const answering = (category: 'menu' | 'goods' | 'novelty', imagesWithItems: number[]) => {
      const result = buildResult(category);
      result.visionExtraction.metadata = { ...result.visionExtraction.metadata!, imagesWithItems };
      return { kind: 'success' as const, result };
    };

    it('puts a numbered label before each image (slices share the number of their image) and maps the numbers back to URLs', async () => {
      const service = new FakeVisionService({
        responses: { menu: answering('menu', [3, 1, 9]), goods: answering('goods', []) },
      });

      const { itemImages } = await callVisionApiForAllCategories(
        service,
        labelledTemplate(),
        { menu: [A, B, C], goods: [B], novelty: [] },
        { prepareImages: sliceA },
      );

      const menuCall = service.calls.find((call) => call.category === 'menu');
      expect(menuCall?.labels).toEqual(['画像1', '画像1', '画像2', '画像3']);
      expect(itemImages).toEqual({ menu: [A, C], goods: [] });
    });

    it('leaves out a category whose result was discarded or whose call failed', async () => {
      const comingSoon = answering('goods', [1]);
      comingSoon.result.visionExtraction.metadata!.hasComingSoonNotice = true;
      const service = new FakeVisionService({
        responses: {
          menu: { kind: 'failure', error: new Error('boom') },
          goods: comingSoon,
          novelty: answering('novelty', [1]),
        },
      });

      const { itemImages, perCategory } = await callVisionApiForAllCategories(service, labelledTemplate(), TRIPLE_IMAGES, {
        prepareImages,
      });

      expect(perCategory.goods.discarded).toBeDefined();
      expect(itemImages).toEqual({ novelty: ['https://example.com/novelty.webp'] });
    });

    it('sends no labels and reports no item images when the template has no image_label', async () => {
      const service = new FakeVisionService({ responses: { menu: answering('menu', [1]) } });

      const { itemImages } = await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, { prepareImages });

      expect(service.calls.every((call) => call.labels.every((label) => label === undefined))).toBe(true);
      expect(itemImages).toEqual({});
    });
  });

  it('forwards maxRetries and timeout options to the underlying service', async () => {
    const service = new FakeVisionService();

    await callVisionApiForAllCategories(service, buildTemplate(), TRIPLE_IMAGES, {
      prepareImages,
      maxRetries: 5,
      timeout: 12345,
    });

    for (const call of service.calls) {
      expect(call.maxRetries).toBe(5);
      expect(call.timeout).toBe(12345);
    }
  });
});
