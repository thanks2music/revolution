/**
 * Layer 1: building the record of one run.
 */
import { describe, expect, it } from '@jest/globals';
import type { StepUsage } from '@/lib/ai/cost/cost-tracker.service';
import { USD_TO_JPY_RATE } from '@/lib/ai/cost/model-pricing';
import {
  buildRunCostRecord,
  countsTowardsArticle,
  jstMonthKey,
  runMode,
  runOutcome,
  toJpy,
} from '@/lib/ai/cost/run-cost-record';

function step(stepId: StepUsage['step'], usd: number, vision?: StepUsage['vision']): StepUsage {
  return {
    step: stepId,
    model: 'model-x',
    usage: { promptTokens: 100, completionTokens: 10, totalTokens: 110 },
    cost: { usd, jpy: usd * USD_TO_JPY_RATE, breakdown: { inputCost: usd, outputCost: 0, cachedCost: 0, cacheCreationCost: 0 } },
    timestamp: new Date(),
    ...(vision ? { vision } : {}),
  } as StepUsage;
}

describe('runMode', () => {
  it('reads a dry run first, even for an update', () => {
    expect(runMode({ dryRun: true, update: {} })).toBe('dry-run');
  });
  it('reads a local run, an update and a creation', () => {
    expect(runMode({ localOnly: true })).toBe('local');
    expect(runMode({ update: {} })).toBe('update');
    expect(runMode({})).toBe('create');
  });
});

describe('runOutcome', () => {
  it('reads a skip before the failure flag (a skip returns success: false)', () => {
    expect(runOutcome({ success: false, skipped: true })).toBe('skipped');
  });
  it('reads a failure, a PR and a run that made no PR', () => {
    expect(runOutcome({ success: false })).toBe('failed');
    expect(runOutcome({ success: true, prResult: {} })).toBe('pr');
    expect(runOutcome({ success: true })).toBe('generated');
  });
});

describe('jstMonthKey', () => {
  it('uses Japan time at the month boundary', () => {
    expect(jstMonthKey(new Date('2026-11-30T14:59:59Z'))).toBe('2026-11');
    expect(jstMonthKey(new Date('2026-11-30T15:00:00Z'))).toBe('2026-12');
  });
});

describe('buildRunCostRecord', () => {
  const at = new Date('2026-12-06T03:00:00Z');

  it('adds up the steps, Vision apart, and keeps what each Vision call read', () => {
    const record = buildRunCostRecord({
      at,
      mode: 'create',
      outcome: 'pr',
      runtime: 'local',
      sourceUrl: 'https://example.com/a',
      postId: 'post-1',
      workSlug: 'work-a',
      steps: [
        step('detail-extraction', 0.01),
        step('vision-api', 0.002, { category: 'menu', imageCount: 3, partCount: 5 }),
        step('vision-api', 0.003, { category: 'goods', imageCount: 2, partCount: 2 }),
      ],
    });
    expect(record.month).toBe('2026-12');
    expect(record.totalUsd).toBeCloseTo(0.015);
    expect(record.visionUsd).toBeCloseTo(0.005);
    expect(record.usdToJpy).toBe(USD_TO_JPY_RATE);
    expect(record.steps[1]).toEqual({
      step: 'vision-api',
      model: 'model-x',
      category: 'menu',
      promptTokens: 100,
      completionTokens: 10,
      usd: 0.002,
      imageCount: 3,
      partCount: 5,
    });
    expect(record.steps[0]).not.toHaveProperty('category');
  });

  it('leaves out the post id and work when the run stopped before they were known (Firestore rejects undefined)', () => {
    const record = buildRunCostRecord({
      at,
      mode: 'create',
      outcome: 'skipped',
      runtime: 'cloud-run',
      sourceUrl: 'https://example.com/a',
      steps: [step('article-selection', 0.001)],
    });
    expect(record).not.toHaveProperty('postId');
    expect(record).not.toHaveProperty('workSlug');
    expect(record).not.toHaveProperty('visionCapped');
    expect(Object.values(record)).not.toContain(undefined);
  });
});

describe('buildRunCostRecord (Vision cap)', () => {
  it('marks a run whose Vision was stopped by the monthly cap', () => {
    const record = buildRunCostRecord({
      at: new Date('2026-12-06T03:00:00Z'),
      mode: 'create',
      outcome: 'pr',
      runtime: 'local',
      sourceUrl: 'https://example.com/a',
      visionCapped: true,
      steps: [step('detail-extraction', 0.01)],
    });
    expect(record.visionCapped).toBe(true);
    expect(record.visionUsd).toBe(0);
  });
});

describe('countsTowardsArticle', () => {
  it('counts the creation and the updates that made a PR', () => {
    expect(countsTowardsArticle({ mode: 'create', outcome: 'pr' })).toBe(true);
    expect(countsTowardsArticle({ mode: 'update', outcome: 'pr' })).toBe(true);
  });

  it('not a run that skipped an event already written (it carries the post id), nor dry runs or local runs', () => {
    expect(countsTowardsArticle({ mode: 'create', outcome: 'skipped' })).toBe(false);
    expect(countsTowardsArticle({ mode: 'update', outcome: 'failed' })).toBe(false);
    expect(countsTowardsArticle({ mode: 'dry-run', outcome: 'generated' })).toBe(false);
    expect(countsTowardsArticle({ mode: 'local', outcome: 'generated' })).toBe(false);
  });
});

describe('toJpy', () => {
  it('uses the price table rate', () => {
    expect(toJpy(2)).toBe(2 * USD_TO_JPY_RATE);
  });
});
