/**
 * The monthly cap on Vision: once Vision's month-to-date total reaches it, the run writes without reading
 * images (like a site that never calls Vision) and its notification says so.
 *
 * The cap is budget, so its amount lives in the private templates (`config/cost-alerts.yaml`,
 * `monthly_vision_cap_jpy`). Without it there is no cap.
 *
 * @module lib/ai/cost/vision-budget
 */
import { getAdminDb } from '@/lib/firebase/admin';
import { Sentry } from '@/lib/observability/sentry';

import { loadCostAlerts, type CostAlerts } from './cost-alerts';
import { jstMonthKey, toJpy } from './run-cost-record';
import type { VisionCap } from './run-cost-report';
import { RunCostStore } from './run-cost-store';

export interface VisionBudgetDeps {
  loadAlerts: () => CostAlerts;
  /** Vision's month-to-date total (USD) of the month (`YYYY-MM`) */
  monthVisionUsd: (month: string) => Promise<number>;
}

const firestoreDeps: VisionBudgetDeps = {
  loadAlerts: () => loadCostAlerts(),
  monthVisionUsd: month => new RunCostStore(getAdminDb()).monthVisionUsd(month),
};

/**
 * The cap that stops Vision for this run, or `undefined` when Vision may be called (no cap, under the cap).
 *
 * **Never throws.** When the cap or the month total cannot be read, Vision is called: one run's Vision costs
 * a few yen, and an article written without reading its images is worse than that. The failure is logged and
 * sent to Sentry as a warning
 */
export async function visionCapReached(
  now: Date = new Date(),
  deps: VisionBudgetDeps = firestoreDeps
): Promise<VisionCap | undefined> {
  const month = jstMonthKey(now);
  try {
    const capJpy = deps.loadAlerts().monthlyVisionCapJpy;
    if (capJpy === undefined) return undefined;
    const monthVisionJpy = toJpy(await deps.monthVisionUsd(month));
    return monthVisionJpy >= capJpy ? { monthVisionJpy, capJpy } : undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`💰 Vision の予算の上限を確かめられませんでした (Vision は呼びます): ${message}`);
    Sentry.captureMessage('Vision cap not checked', {
      level: 'warning',
      fingerprint: ['vision-cap-not-checked'],
      extra: { month, error: message },
    });
    return undefined;
  }
}
