/**
 * Layer 2: the monthly cap on Vision (the alert file and the month total are replaced). The amounts live in
 * the private templates; the tests use made-up ones
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as Sentry from '@sentry/nextjs';

import type { CostAlerts } from '@/lib/ai/cost/cost-alerts';
import { USD_TO_JPY_RATE } from '@/lib/ai/cost/model-pricing';
import { visionCapReached, type VisionBudgetDeps } from '@/lib/ai/cost/vision-budget';

const alerts = (cap?: number): CostAlerts => ({
  monthlyThresholdsJpy: [],
  runWarningJpy: 50,
  ...(cap !== undefined ? { monthlyVisionCapJpy: cap } : {}),
});

function deps(cap: number | undefined, monthVisionJpy: number) {
  const monthVisionUsd = jest.fn<VisionBudgetDeps['monthVisionUsd']>(async () => monthVisionJpy / USD_TO_JPY_RATE);
  return { deps: { loadAlerts: () => alerts(cap), monthVisionUsd }, monthVisionUsd };
}

// 2026-11-30T15:30Z is 2026-12-01 00:30 in Japan
const NOW = new Date('2026-11-30T15:30:00Z');

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.mocked(Sentry.captureMessage).mockClear();
});

describe('visionCapReached', () => {
  it('lets Vision run when there is no cap, without reading the month', async () => {
    const { deps: d, monthVisionUsd } = deps(undefined, 10_000);
    expect(await visionCapReached(NOW, d)).toBeUndefined();
    expect(monthVisionUsd).not.toHaveBeenCalled();
  });

  it("lets Vision run under the cap, reading the Japan-time month's total", async () => {
    const { deps: d, monthVisionUsd } = deps(300, 299);
    expect(await visionCapReached(NOW, d)).toBeUndefined();
    expect(monthVisionUsd).toHaveBeenCalledWith('2026-12');
  });

  it('stops Vision at the cap and above, saying the month total and the cap', async () => {
    expect(await visionCapReached(NOW, deps(300, 300).deps)).toEqual({ monthVisionJpy: expect.closeTo(300), capJpy: 300 });
    expect((await visionCapReached(NOW, deps(300, 450).deps))?.monthVisionJpy).toBeCloseTo(450);
  });

  it.each([
    [
      'the alert file',
      {
        loadAlerts: () => {
          throw new Error('missing');
        },
        monthVisionUsd: async () => 0,
      },
    ],
    [
      'the month total',
      {
        loadAlerts: () => alerts(300),
        monthVisionUsd: async () => {
          throw new Error('unavailable');
        },
      },
    ],
  ])('lets Vision run when %s cannot be read, and tells Sentry', async (_, d: VisionBudgetDeps) => {
    expect(await visionCapReached(NOW, d)).toBeUndefined();
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Vision cap not checked',
      expect.objectContaining({ level: 'warning', fingerprint: ['vision-cap-not-checked'] }),
    );
  });
});
