/**
 * Layer 1: totals over stored run costs.
 */
import { describe, expect, it } from '@jest/globals';

import { formatCostReport, formatRunLines, summarizeRunCosts } from '@/lib/ai/cost/cost-report';
import { USD_TO_JPY_RATE } from '@/lib/ai/cost/model-pricing';
import type { RunCostRecord } from '@/lib/ai/cost/run-cost-record';

const usd = (jpy: number) => jpy / USD_TO_JPY_RATE;

function record(overrides: Partial<RunCostRecord>): RunCostRecord {
  return {
    at: new Date('2026-12-06T03:00:00Z'),
    month: '2026-12',
    mode: 'create',
    outcome: 'pr',
    runtime: 'local',
    sourceUrl: 'https://example.com/a',
    totalUsd: 0,
    visionUsd: 0,
    usdToJpy: USD_TO_JPY_RATE,
    steps: [],
    ...overrides,
  };
}

const records: RunCostRecord[] = [
  record({
    postId: 'post-1',
    workSlug: 'work-a',
    totalUsd: usd(30),
    visionUsd: usd(10),
    steps: [
      { step: 'detail-extraction', model: 'm', promptTokens: 1, completionTokens: 1, usd: usd(20) },
      { step: 'vision-api', category: 'menu', model: 'm', promptTokens: 1, completionTokens: 1, usd: usd(10) },
    ],
  }),
  record({ postId: 'post-1', mode: 'update', totalUsd: usd(15), steps: [] }),
  // A dry run carries a placeholder post id; a dry run of an update carries the real one. Neither is counted
  record({ postId: 'post-1', mode: 'dry-run', totalUsd: usd(100), steps: [] }),
  record({ postId: 'dry-run-1', mode: 'dry-run', totalUsd: usd(5), steps: [] }),
  record({ mode: 'create', outcome: 'skipped', totalUsd: usd(1), steps: [] }),
  // A run that skipped the event already written carries its post id, but is not part of the article's cost
  record({ postId: 'post-1', mode: 'create', outcome: 'skipped', totalUsd: usd(7), steps: [] }),
];

describe('summarizeRunCosts', () => {
  const report = summarizeRunCosts(records);

  it('counts every run in the month, dry runs included', () => {
    expect(report.runs).toBe(6);
    expect(report.usd * USD_TO_JPY_RATE).toBeCloseTo(158);
    expect(report.visionUsd * USD_TO_JPY_RATE).toBeCloseTo(10);
  });

  it('counts an article from its creation and updates only', () => {
    expect(report.articles).toHaveLength(1);
    expect(report.articles[0]).toMatchObject({ postId: 'post-1', workSlug: 'work-a', runs: 2 });
    expect(report.articles[0].usd * USD_TO_JPY_RATE).toBeCloseTo(45);
  });

  it('splits the steps, Vision by category, most expensive first', () => {
    expect(report.byStep.map(line => line.key)).toEqual(['detail-extraction', 'vision-api:menu']);
    expect(report.byMode[0].key).toBe('dry-run');
  });
});

describe('formatCostReport', () => {
  it('prints the totals, the modes, the steps and the articles', () => {
    const text = formatCostReport('2026-12 の費用', summarizeRunCosts(records)).join('\n');
    expect(text).toContain('実行 6 回 · 合計 ¥158');
    expect(text).toContain('- 記事の作成: 3 回');
    expect(text).toContain('- vision-api:menu: 1 回 · ¥10.0');
    expect(text).toContain('- post-1 (work-a): 2 回 · ¥45.0');
  });

  it('prints one line per run with its Vision share, and marks the runs not counted in an article', () => {
    expect(formatRunLines([records[0], records[3]])).toEqual([
      '- 2026-12-06T03:00:00.000Z create pr post-1: ¥30.0 · うち Vision ¥10.0',
      '- 2026-12-06T03:00:00.000Z dry-run pr dry-run-1: ¥5.0 · うち Vision ¥0.0 (記事の費用に含めない)',
    ]);
  });

  it('prints only the total line when nothing ran', () => {
    expect(formatCostReport('2026-11 の費用', summarizeRunCosts([]))).toEqual([
      '## 2026-11 の費用',
      '実行 0 回 · 合計 ¥0.0 ($0.0000) · うち Vision ¥0.0 ($0.0000)',
    ]);
  });
});
