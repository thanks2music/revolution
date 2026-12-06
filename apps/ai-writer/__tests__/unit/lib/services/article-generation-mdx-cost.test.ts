/**
 * Layer 2: `generateMdxFromRSS()` records what the run cost, whatever way it ended, and hands the report
 * to the caller (the entry point puts it in its one notification). The store is replaced.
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

const report = { runJpy: 1.5, visionJpy: 0, month: '2026-12', monthJpy: 10, crossedJpy: [], runWarning: false };
const mockRecordRunCost = jest.fn(async () => report as typeof report | undefined);
jest.mock('@/lib/ai/cost/run-cost', () => ({
  recordRunCost: (...args: unknown[]) => mockRecordRunCost(...(args as [])),
  currentRuntime: () => 'local',
}));

const { extractArticleHtml } = require('@/lib/utils/html-extractor') as { extractArticleHtml: jest.Mock };
const { ArticleGenerationMdxService } = require('@/lib/services/article-generation-mdx.service') as {
  ArticleGenerationMdxService: new () => {
    generateMdxFromRSS: (req: unknown) => Promise<{ success: boolean; cost?: unknown }>;
  };
};

const rssItem = {
  title: '作品名×店舗名コラボカフェ2026',
  link: 'https://example.com/news/1',
  content: '<p>本文</p>',
  contentSnippet: '本文',
  pubDate: new Date('2026-08-15T00:00:00Z').toISOString(),
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  extractArticleHtml.mockRejectedValue(new Error('記事HTMLの取得に失敗'));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the cost of a run', () => {
  it('is recorded for a failed dry run, with the mode, the outcome and the source', async () => {
    const result = await new ArticleGenerationMdxService().generateMdxFromRSS({ rssItem, dryRun: true });

    expect(result.success).toBe(false);
    expect(mockRecordRunCost).toHaveBeenCalledTimes(1);
    const [tracker, input] = mockRecordRunCost.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(tracker).toBeDefined();
    expect(input).toMatchObject({ mode: 'dry-run', outcome: 'failed', runtime: 'local', sourceUrl: rssItem.link });
    expect(input.at).toBeInstanceOf(Date);
    expect(result.cost).toEqual(report);
  });

  it('reads a run that writes an article as a creation', async () => {
    await new ArticleGenerationMdxService().generateMdxFromRSS({ rssItem });
    const [, input] = mockRecordRunCost.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(input.mode).toBe('create');
  });

  it('leaves the cost out when the run called no AI', async () => {
    mockRecordRunCost.mockResolvedValueOnce(undefined);
    const result = await new ArticleGenerationMdxService().generateMdxFromRSS({ rssItem, dryRun: true });
    expect(result).not.toHaveProperty('cost');
  });
});
