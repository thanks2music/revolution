/**
 * Where the run costs are kept.
 *
 * - `ai_writer_run_costs`: one document per run (`RunCostRecord`, automatic id)
 * - `ai_writer_cost_months/{YYYY-MM}`: the month-to-date total (and Vision's part of it) and the thresholds already
 *   announced in Slack
 *
 * Only the Admin SDK writes them (the job and the CLI). `firestore.rules` denies every client, which is the
 * default for a collection it does not list.
 *
 * @module lib/ai/cost/run-cost-store
 */
import { Timestamp, type Firestore } from 'firebase-admin/firestore';

import { pendingThresholds } from './cost-alerts';
import { toJpy, type RunCostRecord } from './run-cost-record';

export const RUN_COSTS_COLLECTION = 'ai_writer_run_costs';
export const COST_MONTHS_COLLECTION = 'ai_writer_cost_months';

export interface MonthAfterRun {
  /** Month-to-date total including this run (USD) */
  monthTotalUsd: number;
  /** Thresholds (JPY) the month total has reached and no notification has announced yet. Ascending */
  crossedJpy: number[];
}

function toFirestore(record: RunCostRecord): Record<string, unknown> {
  // Firestore rejects `undefined`; `buildRunCostRecord` leaves optional fields out instead
  return { ...record, at: Timestamp.fromDate(record.at) };
}

function fromFirestore(data: Record<string, unknown>): RunCostRecord {
  const at = data.at instanceof Timestamp ? data.at.toDate() : new Date(String(data.at));
  return { ...(data as unknown as RunCostRecord), at };
}

export class RunCostStore {
  constructor(private readonly db: Firestore) {}

  /**
   * Store the run and add it to its month, in one transaction so that two runs at the same time do not lose
   * an amount. The thresholds reached are returned, not marked: the caller marks them once its notification
   * was delivered (`markNotified`), so that a notification that did not arrive is sent again by the next run
   * (Slack rule 10). Two runs at the same time may both announce a threshold.
   */
  async record(record: RunCostRecord, thresholdsJpy: readonly number[]): Promise<MonthAfterRun> {
    const monthRef = this.db.collection(COST_MONTHS_COLLECTION).doc(record.month);
    const runRef = this.db.collection(RUN_COSTS_COLLECTION).doc();
    return this.db.runTransaction(async transaction => {
      const { totalUsd: beforeUsd, visionUsd, runCount, notified } = readMonth((await transaction.get(monthRef)).data());
      const monthTotalUsd = beforeUsd + record.totalUsd;
      const crossedJpy = pendingThresholds(toJpy(monthTotalUsd), thresholdsJpy, notified);

      transaction.set(monthRef, {
        month: record.month,
        totalUsd: monthTotalUsd,
        visionUsd: visionUsd + record.visionUsd,
        runCount: runCount + 1,
        notifiedThresholdsJpy: notified,
        updatedAt: Timestamp.fromDate(record.at),
      });
      transaction.set(runRef, toFirestore(record));
      return { monthTotalUsd, crossedJpy };
    });
  }

  /** Mark thresholds as announced in the month (`YYYY-MM`), after the notification carrying them was delivered */
  async markNotified(month: string, thresholdsJpy: readonly number[]): Promise<void> {
    if (thresholdsJpy.length === 0) return;
    const monthRef = this.db.collection(COST_MONTHS_COLLECTION).doc(month);
    await this.db.runTransaction(async transaction => {
      const data = (await transaction.get(monthRef)).data() ?? {};
      const { notified } = readMonth(data);
      const merged = [...new Set([...notified, ...thresholdsJpy])].sort((a, b) => a - b);
      transaction.set(monthRef, { ...data, month, notifiedThresholdsJpy: merged });
    });
  }

  /** Vision's month-to-date total (USD) of the month (`YYYY-MM`, Japan time). 0 for a month not started yet */
  async monthVisionUsd(month: string): Promise<number> {
    return readMonth((await this.db.collection(COST_MONTHS_COLLECTION).doc(month).get()).data()).visionUsd;
  }

  /** The runs of a month (`YYYY-MM`, Japan time), oldest first */
  listMonth(month: string): Promise<RunCostRecord[]> {
    return this.listWhere('month', month);
  }

  /** The runs that carried this post id, oldest first (dry runs included: the caller decides what counts) */
  listPost(postId: string): Promise<RunCostRecord[]> {
    return this.listWhere('postId', postId);
  }

  /** The runs of one source page (the URL the run was given), oldest first. Dry runs included, as above */
  listSource(sourceUrl: string): Promise<RunCostRecord[]> {
    return this.listWhere('sourceUrl', sourceUrl);
  }

  /** One field equal to a value needs no composite index; the records are sorted here, oldest first */
  private async listWhere(field: 'month' | 'postId' | 'sourceUrl', value: string): Promise<RunCostRecord[]> {
    const snapshot = await this.db.collection(RUN_COSTS_COLLECTION).where(field, '==', value).get();
    return snapshot.docs.map(doc => fromFirestore(doc.data())).sort((a, b) => a.at.getTime() - b.at.getTime());
  }
}

/** The month document, with defaults for a month not started yet */
function readMonth(
  data: Record<string, unknown> | undefined
): { totalUsd: number; visionUsd: number; runCount: number; notified: number[] } {
  return {
    totalUsd: typeof data?.totalUsd === 'number' ? data.totalUsd : 0,
    // Months written before Vision's total was kept start it at 0
    visionUsd: typeof data?.visionUsd === 'number' ? data.visionUsd : 0,
    runCount: typeof data?.runCount === 'number' ? data.runCount : 0,
    notified: Array.isArray(data?.notifiedThresholdsJpy) ? (data.notifiedThresholdsJpy as number[]) : [],
  };
}
