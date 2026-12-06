/**
 * Layer 2: recording a run's cost (the store and the alert file are replaced).
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as Sentry from '@sentry/nextjs';

import { createCostTracker } from '@/lib/ai/cost/cost-tracker.service';
import { USD_TO_JPY_RATE } from '@/lib/ai/cost/model-pricing';
import { currentRuntime, markThresholdsNotified, recordRunCost, type MarkNotified, type RunCostDeps } from '@/lib/ai/cost/run-cost';
import { mergeRunCosts } from '@/lib/ai/cost/run-cost-report';
import type { RunCostRecord } from '@/lib/ai/cost/run-cost-record';

const input = {
  at: new Date('2026-12-06T03:00:00Z'),
  mode: 'create' as const,
  outcome: 'pr' as const,
  runtime: 'local' as const,
  sourceUrl: 'https://example.com/a',
  postId: 'post-1',
};

/** A tracker whose calls cost what the test says (a made-up price per token is avoided: the real table is used) */
function trackerWithUsage() {
  const tracker = createCostTracker('https://example.com/a');
  tracker.recordUsage('detail-extraction', 'gemini-3.6-flash', { promptTokens: 10_000, completionTokens: 1_000, totalTokens: 11_000 });
  tracker.recordUsage(
    'vision-api',
    'gemini-3.6-flash',
    { promptTokens: 5_000, completionTokens: 500, totalTokens: 5_500 },
    { category: 'menu', imageCount: 2, partCount: 3 },
  );
  return tracker;
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('recordRunCost', () => {
  it('records nothing for a run that called no AI', async () => {
    const record = jest.fn<RunCostDeps['record']>();
    const report = await recordRunCost(createCostTracker(), input, { loadAlerts: () => ({ monthlyThresholdsJpy: [], runWarningJpy: 1 }), record });
    expect(report).toBeUndefined();
    expect(record).not.toHaveBeenCalled();
  });

  it('stores the record and reports the run, the month and the thresholds crossed', async () => {
    const tracker = trackerWithUsage();
    const stored: RunCostRecord[] = [];
    const report = await recordRunCost(tracker, input, {
      loadAlerts: () => ({ monthlyThresholdsJpy: [100, 200], runWarningJpy: 1_000 }),
      record: async (record, thresholds) => {
        stored.push(record);
        expect(thresholds).toEqual([100, 200]);
        return { monthTotalUsd: 150 / USD_TO_JPY_RATE, crossedJpy: [100] };
      },
    });
    const summary = tracker.getSummary();
    expect(stored[0].steps).toHaveLength(2);
    expect(stored[0].postId).toBe('post-1');
    expect(report).toEqual({
      runJpy: summary.totalJpy,
      month: '2026-12',
      visionJpy: summary.steps[1].cost.jpy,
      monthJpy: expect.closeTo(150),
      crossedJpy: [100],
      runWarning: false,
      runWarningJpy: 1_000,
    });
  });

  it('stores and reports a run whose Vision was stopped by the monthly cap', async () => {
    const stored: RunCostRecord[] = [];
    const visionCapped = { monthVisionJpy: 320, capJpy: 300 };
    const report = await recordRunCost(
      trackerWithUsage(),
      { ...input, visionCapped },
      {
        loadAlerts: () => ({ monthlyThresholdsJpy: [], runWarningJpy: 1_000 }),
        record: async record => {
          stored.push(record);
          return { monthTotalUsd: 1, crossedJpy: [] };
        },
      },
    );
    expect(stored[0].visionCapped).toBe(true);
    expect(report?.visionCapped).toEqual(visionCapped);
  });

  it('reports what the article took from the images (for the notice to check them)', async () => {
    const visionReads = { menu: 11, goods: 6, novelty: 3, characters: 0 };
    const report = await recordRunCost(
      trackerWithUsage(),
      { ...input, visionReads },
      { loadAlerts: () => ({ monthlyThresholdsJpy: [], runWarningJpy: 1_000 }), record: async () => ({ monthTotalUsd: 1, crossedJpy: [] }) },
    );
    expect(report?.visionReads).toEqual(visionReads);
  });

  it('warns when the run cost more than the warning amount', async () => {
    const report = await recordRunCost(trackerWithUsage(), input, {
      loadAlerts: () => ({ monthlyThresholdsJpy: [], runWarningJpy: 0.0001 }),
      record: async () => ({ monthTotalUsd: 1, crossedJpy: [] }),
    });
    expect(report?.runWarning).toBe(true);
  });

  it('does not throw when the record cannot be stored, and says so', async () => {
    const report = await recordRunCost(trackerWithUsage(), input, {
      loadAlerts: () => ({ monthlyThresholdsJpy: [100], runWarningJpy: 1_000 }),
      record: async () => {
        throw new Error('permission denied');
      },
    });
    expect(report?.recordFailed).toBe(true);
    expect(report?.monthJpy).toBeUndefined();
    expect(report?.runJpy).toBeGreaterThan(0);
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Run cost not recorded',
      expect.objectContaining({ level: 'warning', fingerprint: ['run-cost-not-recorded'] }),
    );
  });

  it('still stores the cost when the alert file cannot be read, and says the alerts were not checked', async () => {
    const record = jest.fn<RunCostDeps['record']>(async () => ({ monthTotalUsd: 1, crossedJpy: [] }));
    const report = await recordRunCost(trackerWithUsage(), input, {
      loadAlerts: () => {
        throw new Error('The cost alerts file is missing');
      },
      record,
    });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ postId: 'post-1' }), []);
    expect(report).toMatchObject({ alertsUnavailable: true, month: '2026-12', runWarning: false });
    expect(report?.recordFailed).toBeUndefined();
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Cost alerts not loaded',
      expect.objectContaining({ level: 'warning', fingerprint: ['cost-alerts-not-loaded'] }),
    );
  });
});

describe('markThresholdsNotified', () => {
  const report = (month: string | undefined, crossedJpy: number[]) => ({
    runJpy: 1,
    visionJpy: 0,
    crossedJpy,
    runWarning: false,
    ...(month ? { month } : {}),
  });

  it('marks the thresholds of each month once, and skips runs with nothing to mark', async () => {
    const mark = jest.fn<MarkNotified>(async () => {});
    await markThresholdsNotified(
      [report('2026-12', [100]), undefined, report('2026-12', [100, 200]), report('2026-12', []), report(undefined, [300])],
      mark,
    );
    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith('2026-12', [100, 200]);
  });

  it('does not throw when the mark cannot be stored', async () => {
    const mark = jest.fn<MarkNotified>(async () => {
      throw new Error('unavailable');
    });
    await expect(markThresholdsNotified([report('2026-12', [100])], mark)).resolves.toBeUndefined();
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Cost thresholds not marked as notified',
      expect.objectContaining({ level: 'warning', fingerprint: ['cost-thresholds-not-marked'] }),
    );
  });
});

describe('currentRuntime', () => {
  it('reads Cloud Run services and jobs', () => {
    expect(currentRuntime({ K_SERVICE: 'svc' } as NodeJS.ProcessEnv)).toBe('cloud-run');
    expect(currentRuntime({ CLOUD_RUN_JOB: 'job' } as NodeJS.ProcessEnv)).toBe('cloud-run');
    expect(currentRuntime({} as NodeJS.ProcessEnv)).toBe('local');
  });
});

describe('mergeRunCosts', () => {
  const first = { runJpy: 10, visionJpy: 2, monthJpy: 110, crossedJpy: [100], runWarning: false, runWarningJpy: 50 };
  const second = { runJpy: 20, visionJpy: 5, monthJpy: 130, crossedJpy: [], runWarning: false, runWarningJpy: 50 };

  it('returns whichever exists when one run called no AI', () => {
    expect(mergeRunCosts([first, undefined])).toBe(first);
    expect(mergeRunCosts([undefined, second])).toBe(second);
    expect(mergeRunCosts([undefined, undefined])).toBeUndefined();
  });

  it('adds the runs and keeps the later month total and every threshold crossed', () => {
    expect(mergeRunCosts([first, second])).toEqual({
      runJpy: 30,
      visionJpy: 7,
      monthJpy: 130,
      crossedJpy: [100],
      runWarning: false,
      runWarningJpy: 50,
    });
  });

  it('keeps a failed record and unread alerts visible', () => {
    expect(mergeRunCosts([first, { ...second, monthJpy: undefined, recordFailed: true, alertsUnavailable: true }])).toMatchObject({
      monthJpy: 110,
      recordFailed: true,
      alertsUnavailable: true,
    });
  });

  it('drops the first run\'s thresholds when the second run fell in the next month', () => {
    const combined = mergeRunCosts([
      { ...first, month: '2026-11', crossedJpy: [100] },
      { ...second, month: '2026-12', crossedJpy: [200] },
    ]);
    expect(combined).toMatchObject({ month: '2026-12', crossedJpy: [200] });
  });

  it('merges the URLs of a scheduled run, skipping those that called no AI', () => {
    expect(
      mergeRunCosts([
        { ...first, runJpy: 10, visionJpy: 1, monthJpy: 110, crossedJpy: [100] },
        undefined,
        { ...second, runJpy: 20, visionJpy: 2, monthJpy: 130, crossedJpy: [] },
      ]),
    ).toMatchObject({ runJpy: 30, visionJpy: 3, monthJpy: 130, crossedJpy: [100] });
  });

  it('keeps a Vision stopped by the cap visible, the later run winning', () => {
    const early = { monthVisionJpy: 300, capJpy: 300 };
    const late = { monthVisionJpy: 310, capJpy: 300 };
    expect(mergeRunCosts([{ ...first, visionCapped: early }, second])?.visionCapped).toEqual(early);
    expect(mergeRunCosts([{ ...first, visionCapped: early }, { ...second, visionCapped: late }])?.visionCapped).toEqual(late);
    expect(mergeRunCosts([first, second])).not.toHaveProperty('visionCapped');
  });

  it("reports what the later run's article took from the images (the first run's article was not made)", () => {
    const reads = { menu: 2, goods: 0, novelty: 0, characters: 0 };
    expect(mergeRunCosts([first, { ...second, visionReads: reads }])?.visionReads).toEqual(reads);
    expect(mergeRunCosts([{ ...first, visionReads: reads }, second])).not.toHaveProperty('visionReads');
  });

  it('keeps the month the costs were added to', () => {
    expect(mergeRunCosts([{ ...first, month: '2026-12' }, { ...second, month: '2026-12' }])?.month).toBe('2026-12');
  });
});
