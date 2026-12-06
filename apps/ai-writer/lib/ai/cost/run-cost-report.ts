/**
 * What a run's notification shows about its cost (pure).
 *
 * @module lib/ai/cost/run-cost-report
 */
import type { VisionReadCounts } from '@/lib/services/vision-api/vision-reads';

/** What the run's notification shows about cost (JPY, estimated) */
export interface RunCostReport {
  runJpy: number;
  visionJpy: number;
  /** The month (`YYYY-MM`, Japan time) the cost was added to. Absent when the record could not be stored */
  month?: string;
  /** Month-to-date total including this run. Absent when the record could not be stored */
  monthJpy?: number;
  /**
   * Monthly thresholds the month total has reached and no notification has announced yet. Ascending.
   * The entry point that delivers the notification marks them (`markThresholdsNotified`)
   */
  crossedJpy: number[];
  /** The run cost more than the per-run warning amount */
  runWarning: boolean;
  /** The per-run warning amount (absent when the alert file could not be read) */
  runWarningJpy?: number;
  /** The cost could not be stored (the month total and the thresholds are unknown) */
  recordFailed?: boolean;
  /** The alert amounts could not be read: the cost was stored, but no threshold or warning was checked */
  alertsUnavailable?: boolean;
  /** Vision was not called because its month-to-date total had reached the cap */
  visionCapped?: VisionCap;
  /** What the article used from Vision (absent when nothing): a person checks it against the images */
  visionReads?: VisionReadCounts;
}

/** Why Vision was stopped: its month-to-date total (JPY, before the run) and the cap */
export interface VisionCap {
  monthVisionJpy: number;
  capJpy: number;
}

/**
 * The costs of several runs reported in one notification, in the order they ran: the two runs of a request
 * built again from its archive article, or the URLs one scheduled run tried. `undefined` when none called AI
 */
export function mergeRunCosts(costs: ReadonlyArray<RunCostReport | undefined>): RunCostReport | undefined {
  return costs.reduce<RunCostReport | undefined>((merged, cost) => (merged && cost ? mergeTwo(merged, cost) : merged ?? cost), undefined);
}

function mergeTwo(first: RunCostReport, second: RunCostReport): RunCostReport {
  const recordFailed = first.recordFailed || second.recordFailed;
  const alertsUnavailable = first.alertsUnavailable || second.alertsUnavailable;
  const month = second.month ?? first.month;
  const visionCapped = second.visionCapped ?? first.visionCapped;
  // The article is the later run's (the first of the two runs of a request built again from its archive failed):
  // what the first run read from the images is not in it
  const visionReads = second.visionReads;
  // Across midnight at a month's end, the earlier run's thresholds belong to the month that ended: they are
  // dropped rather than shown and marked as announced in the new month
  const firstCrossed = first.month && second.month && first.month !== second.month ? [] : first.crossedJpy;
  return {
    runJpy: first.runJpy + second.runJpy,
    visionJpy: first.visionJpy + second.visionJpy,
    ...(month ? { month } : {}),
    monthJpy: second.monthJpy ?? first.monthJpy,
    crossedJpy: [...new Set([...firstCrossed, ...second.crossedJpy])].sort((a, b) => a - b),
    // The warning is about one run, so it is not checked again against the total
    runWarning: first.runWarning || second.runWarning,
    runWarningJpy: second.runWarningJpy ?? first.runWarningJpy,
    ...(recordFailed ? { recordFailed } : {}),
    ...(alertsUnavailable ? { alertsUnavailable } : {}),
    ...(visionCapped ? { visionCapped } : {}),
    ...(visionReads ? { visionReads } : {}),
  };
}
