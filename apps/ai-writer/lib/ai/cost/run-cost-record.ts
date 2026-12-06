/**
 * The cost of one AI Writer run (one article created, updated or tried in a dry run), as stored in Firestore.
 *
 * The amounts are estimates: tokens times the price table (`model-pricing.ts`), converted to JPY at the
 * table's fixed rate. The bill is the source of truth for what was actually paid.
 *
 * @module lib/ai/cost/run-cost-record
 */
import { toJstDateString } from '@/lib/utils/date';

import type { StepUsage } from './cost-tracker.service';
import { USD_TO_JPY_RATE } from './model-pricing';

/**
 * - `create` / `update`: a run that may make an article PR. Only those that made one count towards an article's cost
 * - `dry-run`: a run that makes no PR (`pnpm debug:mdx --dry-run` and `--local`). Counted in the month only
 * - `local`: `pnpm debug:mdx --upload-images` (images go to R2, the article is saved locally, no PR). Counted in the month only
 */
export type RunMode = 'create' | 'update' | 'dry-run' | 'local';

/** How the run ended (`pr` = an article PR was made) */
export type RunOutcome = 'pr' | 'generated' | 'skipped' | 'failed';

export interface RunCostStep {
  step: string;
  model: string;
  /** Vision calls only: the category the call read */
  category?: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
  cacheCreationTokens?: number;
  usd: number;
  /** Vision calls only */
  imageCount?: number;
  /** Vision calls only: parts sent after tall images were split */
  partCount?: number;
}

export interface RunCostRecord {
  at: Date;
  /** `YYYY-MM` in Japan time (the month the cost counts towards) */
  month: string;
  mode: RunMode;
  outcome: RunOutcome;
  /** `cloud-run` for the scheduled job and the service, `local` for a run on a laptop */
  runtime: 'cloud-run' | 'local';
  sourceUrl: string;
  /** Absent when the run stopped before the post id was known. A placeholder in `dry-run` / `local` */
  postId?: string;
  workSlug?: string;
  totalUsd: number;
  visionUsd: number;
  /** Vision was not called because its month-to-date total had reached the cap */
  visionCapped?: true;
  /** The JPY rate the record was written with */
  usdToJpy: number;
  steps: RunCostStep[];
}

export function runMode(request: { dryRun?: boolean; localOnly?: boolean; update?: unknown }): RunMode {
  if (request.dryRun) return 'dry-run';
  if (request.localOnly) return 'local';
  return request.update ? 'update' : 'create';
}

export function runOutcome(result: { success: boolean; skipped?: boolean; prResult?: unknown }): RunOutcome {
  if (result.skipped) return 'skipped';
  if (!result.success) return 'failed';
  return result.prResult ? 'pr' : 'generated';
}

/** `YYYY-MM` of the date in Japan time */
export function jstMonthKey(date: Date): string {
  return toJstDateString(date).slice(0, 7);
}

function toStep(s: StepUsage): RunCostStep {
  const step: RunCostStep = {
    step: s.step,
    model: s.model,
    promptTokens: s.usage.promptTokens,
    completionTokens: s.usage.completionTokens,
    usd: s.cost.usd,
  };
  if (s.usage.cachedTokens) step.cachedTokens = s.usage.cachedTokens;
  if (s.usage.cacheCreationTokens) step.cacheCreationTokens = s.usage.cacheCreationTokens;
  if (s.vision) {
    step.category = s.vision.category;
    step.imageCount = s.vision.imageCount;
    step.partCount = s.vision.partCount;
  }
  return step;
}

export interface RunCostInput {
  at: Date;
  mode: RunMode;
  outcome: RunOutcome;
  runtime: RunCostRecord['runtime'];
  sourceUrl: string;
  postId?: string;
  workSlug?: string;
  /** Vision was stopped by the monthly cap */
  visionCapped?: boolean;
  steps: StepUsage[];
}

export function buildRunCostRecord(input: RunCostInput): RunCostRecord {
  const steps = input.steps.map(toStep);
  const sum = (list: RunCostStep[]) => list.reduce((total, s) => total + s.usd, 0);
  const record: RunCostRecord = {
    at: input.at,
    month: jstMonthKey(input.at),
    mode: input.mode,
    outcome: input.outcome,
    runtime: input.runtime,
    sourceUrl: input.sourceUrl,
    totalUsd: sum(steps),
    visionUsd: sum(steps.filter(s => s.step === 'vision-api')),
    usdToJpy: USD_TO_JPY_RATE,
    steps,
  };
  if (input.postId) record.postId = input.postId;
  if (input.workSlug) record.workSlug = input.workSlug;
  if (input.visionCapped) record.visionCapped = true;
  return record;
}

/**
 * Runs that count towards an article's cost: its creation and its updates, i.e. the runs that made its PR.
 * A run that skipped an event already written carries that article's post id, but made nothing for it
 */
export function countsTowardsArticle(record: Pick<RunCostRecord, 'mode' | 'outcome'>): boolean {
  return (record.mode === 'create' || record.mode === 'update') && record.outcome === 'pr';
}

export const toJpy = (usd: number): number => usd * USD_TO_JPY_RATE;
