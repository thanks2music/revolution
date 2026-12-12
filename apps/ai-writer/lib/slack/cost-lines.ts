/**
 * The cost lines of the run notifications (pure). Amounts are estimates in JPY (`lib/ai/cost/`).
 *
 * @module lib/slack/cost-lines
 */
import type { RunCostReport } from '../ai/cost/run-cost-report';
import { escapeAndTruncate } from '@revolution/slack/text';
import {
  describeCorrectedCharacters,
  describeUnconfirmedCharacters,
  describeVisionReads,
  usedVisionReads,
} from '../services/vision-api/vision-reads';

/** `¥0.42` / `¥12.3` / `¥1,234` (small amounts keep their decimals, so a cheap run does not read as free) */
export function formatYen(jpy: number): string {
  if (jpy < 10) return `¥${jpy.toFixed(2)}`;
  if (jpy < 100) return `¥${jpy.toFixed(1)}`;
  return `¥${Math.round(jpy).toLocaleString('en-US')}`;
}

/** `¥12.3 (Vision ¥4.5)` */
export function runCostText(cost: Pick<RunCostReport, 'runJpy' | 'visionJpy'>): string {
  return `${formatYen(cost.runJpy)} (Vision ${formatYen(cost.visionJpy)})`;
}

/** The month total, or why it is unknown */
export function monthCostText(cost: Pick<RunCostReport, 'monthJpy' | 'recordFailed'>): string {
  if (cost.recordFailed || cost.monthJpy === undefined) return '今月の累計: 不明 (費用を記録できませんでした)';
  return `今月の累計: ${formatYen(cost.monthJpy)}`;
}

/** The monthly thresholds reached and not announced yet. Empty when none */
export function crossedText(crossedJpy: readonly number[]): string | undefined {
  if (crossedJpy.length === 0) return undefined;
  return `💸 今月の累計が ${crossedJpy.map(formatYen).join('・')} を超えました`;
}

/** The per-run warning. Empty when the run stayed under it */
export function runWarningText(cost: Pick<RunCostReport, 'runJpy' | 'runWarning' | 'runWarningJpy'>): string | undefined {
  if (!cost.runWarning) return undefined;
  const limit = cost.runWarningJpy !== undefined ? ` (${formatYen(cost.runWarningJpy)}) ` : ' ';
  return `⚠️ 1 回の実行の費用 ${formatYen(cost.runJpy)} が警告の額${limit}を超えました`;
}

/** Vision was not called because its month-to-date total reached the cap. Empty when it was not stopped */
export function visionCappedText(cost: Pick<RunCostReport, 'visionCapped'>): string | undefined {
  if (!cost.visionCapped) return undefined;
  const { monthVisionJpy, capJpy } = cost.visionCapped;
  return (
    `🛑 Vision を予算の上限で止めました (今月の Vision ${formatYen(monthVisionJpy)} / 上限 ${formatYen(capJpy)})。` +
    '画像の品名は読まずに書いています。翌月に --update で書き直せます'
  );
}

/** The longest list of unconfirmed names put in a notification (characters) */
const UNCONFIRMED_MAX = 300;

/**
 * The article used what Vision read from images: a person checks it against the images (Vision misreads
 * characters at times). Not an alert: it does not call anyone on its own. Empty when nothing was used
 */
export function visionReadsText(cost: Pick<RunCostReport, 'visionReads'>): string | undefined {
  if (!cost.visionReads || !usedVisionReads(cost.visionReads)) return undefined;
  const line = `👁️ 画像から読んだ品目 (Vision): ${describeVisionReads(cost.visionReads)}。画像と照らして確かめてください`;
  const unconfirmed = describeUnconfirmedCharacters(cost.visionReads);
  const corrected = describeCorrectedCharacters(cost.visionReads);
  // the names come from images: escape them without cutting an entity in half. No redaction (redactSecrets
  // lives in messages.ts, which imports this file): a name read from an image carries no secret
  return [
    line,
    unconfirmed && `⚠️ 名前の辞書にも公式の文章にも無いキャラクター名: ${escapeAndTruncate(unconfirmed, UNCONFIRMED_MAX)}`,
    corrected && `⚠️ 辞書の 1 字違いの名前に寄せたキャラクター名: ${escapeAndTruncate(corrected, UNCONFIRMED_MAX)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export const RECORD_FAILED_TEXT = '⚠️ 費用を記録できませんでした (今月の累計と段階の知らせが抜けます)';
export const ALERTS_UNAVAILABLE_TEXT = '⚠️ 費用の段階の設定を読めませんでした (段階と 1 回の警告を判定していません)';

/** Lines about the month: thresholds reached, a cost not stored, no alert amounts */
export function monthAlertLines(cost: RunCostReport): string[] {
  const lines = [crossedText(cost.crossedJpy)];
  if (cost.recordFailed) lines.push(RECORD_FAILED_TEXT);
  if (cost.alertsUnavailable) lines.push(ALERTS_UNAVAILABLE_TEXT);
  return lines.filter((line): line is string => line !== undefined);
}

/** The lines about this run alone: over the warning, Vision stopped by the cap */
export function runAlertLines(cost: RunCostReport): string[] {
  return [runWarningText(cost), visionCappedText(cost)].filter((line): line is string => line !== undefined);
}

/** Every line that should catch the eye: the month's lines and this run's */
export function costAlertLines(cost: RunCostReport): string[] {
  return [...monthAlertLines(cost), ...runAlertLines(cost)];
}
