import { existsSync, readFileSync } from 'fs';
import { load as yamlLoad } from 'js-yaml';
import { z } from 'zod';
import { COST_ALERTS_PATH } from '../../config/types';

const positiveYen = z.number().positive();

const costAlertsFileSchema = z
  .object({
    /** Month-to-date totals (JPY) that add a line to the run's notification once per month */
    monthly_thresholds_jpy: z.array(positiveYen),
    /** One run (article AI + Vision) above this (JPY) adds a warning to the run's notification */
    run_warning_jpy: positiveYen,
    /** Vision's month-to-date total (JPY) at which Vision is no longer called this month. Absent: no cap */
    monthly_vision_cap_jpy: positiveYen.optional(),
  })
  .strict();

export interface CostAlerts {
  /** Ascending, without duplicates */
  monthlyThresholdsJpy: number[];
  runWarningJpy: number;
  /** Absent when there is no cap */
  monthlyVisionCapJpy?: number;
}

/**
 * Parses the cost alert file. Throws when it is malformed.
 * The amounts are budget, so they live in the private templates (`config/cost-alerts.yaml`), not here
 */
export function parseCostAlerts(yamlText: string): CostAlerts {
  const file = costAlertsFileSchema.parse(yamlLoad(yamlText));
  return {
    monthlyThresholdsJpy: [...new Set(file.monthly_thresholds_jpy)].sort((a, b) => a - b),
    runWarningJpy: file.run_warning_jpy,
    ...(file.monthly_vision_cap_jpy !== undefined ? { monthlyVisionCapJpy: file.monthly_vision_cap_jpy } : {}),
  };
}

let cached: CostAlerts | undefined;

/**
 * Reads the cost alerts. The file is required (the templates validator checks that it is there):
 * a run that cannot tell its budget should say so rather than stay silent
 */
export function loadCostAlerts(path: string = COST_ALERTS_PATH): CostAlerts {
  if (path === COST_ALERTS_PATH && cached) return cached;
  if (!existsSync(path)) throw new Error(`The cost alerts file is missing: ${path}`);
  try {
    const alerts = parseCostAlerts(readFileSync(path, 'utf8'));
    if (path === COST_ALERTS_PATH) cached = alerts;
    return alerts;
  } catch (error) {
    throw new Error(
      `Failed to load the cost alerts from ${path}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * The monthly thresholds to announce: reached by the month total and not yet announced this month. Ascending.
 *
 * A threshold is marked as announced only after the notification was delivered (`markNotified`), so one whose
 * notification did not arrive (a local run without Slack, a failed send) is announced again by the next run
 */
export function pendingThresholds(
  totalJpy: number,
  thresholds: readonly number[],
  alreadyNotified: readonly number[]
): number[] {
  return thresholds.filter(t => t <= totalJpy && !alreadyNotified.includes(t));
}
