/**
 * Record what one run cost and tell the caller what to report (the run's notification carries it).
 *
 * Never throws: a run that wrote its article must not fail because its cost could not be stored.
 * A failure is reported instead (`recordFailed`), so that the notification says the month total is unknown.
 *
 * @module lib/ai/cost/run-cost
 */
import { getAdminDb } from '@/lib/firebase/admin';
import { Sentry } from '@/lib/observability/sentry';

import { loadCostAlerts, type CostAlerts } from './cost-alerts';
import type { CostTrackerService } from './cost-tracker.service';
import { buildRunCostRecord, toJpy, type RunCostInput, type RunCostRecord } from './run-cost-record';
import type { RunCostReport, VisionCap } from './run-cost-report';
import type { VisionReadCounts } from '@/lib/services/vision-api/vision-reads';
import { RunCostStore, type MonthAfterRun } from './run-cost-store';

export interface RunCostDeps {
  loadAlerts: () => CostAlerts;
  record: (record: RunCostRecord, thresholdsJpy: readonly number[]) => Promise<MonthAfterRun>;
}

const firestoreDeps: RunCostDeps = {
  loadAlerts: () => loadCostAlerts(),
  record: (record, thresholds) => new RunCostStore(getAdminDb()).record(record, thresholds),
};

export type MarkNotified = (month: string, thresholdsJpy: readonly number[]) => Promise<void>;

const firestoreMarkNotified: MarkNotified = (month, thresholds) =>
  new RunCostStore(getAdminDb()).markNotified(month, thresholds);

/** Where the run is executing (Cloud Run sets `K_SERVICE` for a service and `CLOUD_RUN_JOB` for a job) */
export function currentRuntime(env: NodeJS.ProcessEnv = process.env): RunCostRecord['runtime'] {
  return env.K_SERVICE || env.CLOUD_RUN_JOB ? 'cloud-run' : 'local';
}

/**
 * @returns `undefined` when the run called no AI (nothing to record)
 */
export async function recordRunCost(
  tracker: CostTrackerService,
  {
    visionCapped,
    visionReads,
    ...input
  }: Omit<RunCostInput, 'steps' | 'visionCapped'> & { visionCapped?: VisionCap; visionReads?: VisionReadCounts },
  deps: RunCostDeps = firestoreDeps
): Promise<RunCostReport | undefined> {
  if (!tracker.hasUsage()) return undefined;
  const record = buildRunCostRecord({ ...input, visionCapped: !!visionCapped, steps: tracker.getSummary().steps });
  const report: RunCostReport = {
    runJpy: toJpy(record.totalUsd),
    visionJpy: toJpy(record.visionUsd),
    crossedJpy: [],
    runWarning: false,
    ...(visionCapped ? { visionCapped } : {}),
    ...(visionReads ? { visionReads } : {}),
  };

  const where = { mode: record.mode, month: record.month };
  let alerts: CostAlerts | undefined;
  try {
    alerts = deps.loadAlerts();
    report.runWarningJpy = alerts.runWarningJpy;
    report.runWarning = report.runJpy > alerts.runWarningJpy;
  } catch (error) {
    // The cost is still stored: only the thresholds and the warning are not checked
    report.alertsUnavailable = true;
    warn('Cost alerts not loaded', 'cost-alerts-not-loaded', '💰 費用の段階を読めませんでした', error, where);
  }

  try {
    const month = await deps.record(record, alerts?.monthlyThresholdsJpy ?? []);
    report.month = record.month;
    report.monthJpy = toJpy(month.monthTotalUsd);
    report.crossedJpy = month.crossedJpy;
    console.log(
      `💰 費用を記録しました: この実行 ¥${report.runJpy.toFixed(1)} (Vision ¥${report.visionJpy.toFixed(1)}) / ${record.month} の累計 ¥${report.monthJpy.toFixed(0)}`
    );
  } catch (error) {
    report.recordFailed = true;
    warn('Run cost not recorded', 'run-cost-not-recorded', `💰 費用を記録できませんでした (この実行 ¥${report.runJpy.toFixed(1)})`, error, where);
  }
  return report;
}

/** Log a cost problem and send a Sentry warning (no-op under tsx: the console line and the Slack line remain) */
function warn(title: string, fingerprint: string, line: string, error: unknown, extra: Record<string, unknown>): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`${line}: ${message}`);
  Sentry.captureMessage(title, { level: 'warning', fingerprint: [fingerprint], extra: { ...extra, error: message } });
}

/**
 * Mark the thresholds the costs announced, once the notification carrying them was delivered.
 * Call it only after a successful send: a threshold left unmarked is announced again by the next run.
 * **Never throws** (an unmarked threshold is announced twice, which is better than failing the run).
 */
export async function markThresholdsNotified(
  costs: ReadonlyArray<RunCostReport | undefined>,
  markNotified: MarkNotified = firestoreMarkNotified
): Promise<void> {
  const byMonth = new Map<string, Set<number>>();
  for (const cost of costs) {
    if (!cost?.month || cost.crossedJpy.length === 0) continue;
    const thresholds = byMonth.get(cost.month) ?? new Set<number>();
    cost.crossedJpy.forEach(t => thresholds.add(t));
    byMonth.set(cost.month, thresholds);
  }
  for (const [month, thresholds] of byMonth) {
    try {
      await markNotified(month, [...thresholds]);
    } catch (error) {
      warn('Cost thresholds not marked as notified', 'cost-thresholds-not-marked', `💰 段階を通知済みにできませんでした (${month})`, error, { month });
    }
  }
}
