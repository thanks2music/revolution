/**
 * Layer 2: the Vision step stops at the monthly cap. The cap check, the config and the Vision service are
 * replaced; the step itself is the real one
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('@/lib/utils/html-extractor', () => ({
  extractArticleHtml: jest.fn(),
  extractContentHtml: jest.fn(),
  extractPageLinks: jest.fn(),
}));
// The GitHub and image modules pull ESM-only packages in; stop them from loading (as the other service tests do)
jest.mock('@/lib/github/create-mdx-pr', () => ({ createMdxPr: jest.fn() }));
jest.mock('@/lib/github/update-mdx-pr', () => ({ createUpdateMdxPr: jest.fn() }));
jest.mock('@/lib/firestore/event-deduplication', () => ({
  checkEventDuplication: jest.fn(),
  registerNewEvent: jest.fn(),
  updateEventStatus: jest.fn(),
}));
jest.mock('@/lib/services/r2-storage.service', () => ({ getR2StorageService: jest.fn() }));

const mockCapReached = jest.fn<() => Promise<{ monthVisionJpy: number; capJpy: number } | undefined>>();
jest.mock('@/lib/ai/cost/vision-budget', () => ({ visionCapReached: () => mockCapReached() }));
jest.mock('@/lib/services/vision-api/vision-targets', () => ({
  determineVisionTargets: () => ({ categories: ['menu'], missingFields: ['メニュー名'] }),
}));
jest.mock('@/lib/services/config-loader.service', () => ({
  getConfigLoaderService: () => ({ loadStoreUrlPatterns: async () => ({ vision_skip_hosts: [] }) }),
}));
const mockCreateVision = jest.fn(() => {
  throw new Error('Vision must not be created in these tests');
});
jest.mock('@/lib/services/vision-api/vision-api-service.factory', () => ({
  VisionApiServiceFactory: { create: () => mockCreateVision() },
}));

const { ArticleGenerationMdxService } = require('@/lib/services/article-generation-mdx.service') as {
  ArticleGenerationMdxService: new () => unknown;
};
const { createCostTracker } = require('@/lib/ai/cost/cost-tracker.service') as typeof import('@/lib/ai/cost/cost-tracker.service');

type VisionStep = (
  extraction: unknown,
  categoryImages: unknown,
  officialHtml: string | undefined,
  costTracker: unknown,
  officialUrl?: string | null,
) => Promise<{ extraction: unknown; result: { called: boolean; budgetCapped?: unknown } }>;

const runVisionStep = (): Promise<Awaited<ReturnType<VisionStep>>> => {
  const service = new ArticleGenerationMdxService() as { runVisionStep: VisionStep };
  const extraction = { メニュー名: [] };
  const images = { menu: [{ url: 'https://example.com/m.jpg' }], goods: [], novelty: [] };
  return service.runVisionStep.call(service, extraction, images, undefined, createCostTracker(), 'https://example.com/event');
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('the Vision step at the monthly cap', () => {
  it('does not call Vision once the cap is reached, and says why', async () => {
    const cap = { monthVisionJpy: 300, capJpy: 300 };
    mockCapReached.mockResolvedValue(cap);

    const { extraction, result } = await runVisionStep();

    expect(mockCreateVision).not.toHaveBeenCalled();
    expect(result).toMatchObject({ called: false, budgetCapped: cap });
    expect(extraction).toEqual({ メニュー名: [] });
  });

  it('goes on to Vision under the cap', async () => {
    mockCapReached.mockResolvedValue(undefined);

    const { result } = await runVisionStep();

    expect(mockCreateVision).toHaveBeenCalledTimes(1);
    expect(result.called).toBe(true);
    expect(result.budgetCapped).toBeUndefined();
  });
});
