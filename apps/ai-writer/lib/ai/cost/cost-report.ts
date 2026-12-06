/**
 * Totals over stored run costs (pure), for `pnpm cost:report`.
 *
 * - A month counts every run, dry runs included (they are billed too)
 * - An article counts its create and update runs only: a dry run or a local run makes no PR,
 *   and its post id is a placeholder
 *
 * @module lib/ai/cost/cost-report
 */
import { countsTowardsArticle, toJpy, type RunCostRecord, type RunMode } from './run-cost-record';

export interface CostLine {
  key: string;
  runs: number;
  usd: number;
}

export interface ArticleCost {
  postId: string;
  workSlug?: string;
  runs: number;
  usd: number;
  visionUsd: number;
}

export interface CostReport {
  runs: number;
  usd: number;
  visionUsd: number;
  byMode: CostLine[];
  /** `vision-api:menu` etc. for Vision, the step id otherwise. Most expensive first */
  byStep: CostLine[];
  /** Most expensive first */
  articles: ArticleCost[];
}

function addTo(lines: Map<string, CostLine>, key: string, usd: number, runs = 1): void {
  const line = lines.get(key) ?? { key, runs: 0, usd: 0 };
  line.runs += runs;
  line.usd += usd;
  lines.set(key, line);
}

const byCost = <T extends { usd: number }>(a: T, b: T) => b.usd - a.usd;

export function summarizeRunCosts(records: readonly RunCostRecord[]): CostReport {
  const byMode = new Map<string, CostLine>();
  const byStep = new Map<string, CostLine>();
  const articles = new Map<string, ArticleCost>();

  for (const record of records) {
    addTo(byMode, record.mode, record.totalUsd);
    for (const step of record.steps) {
      addTo(byStep, step.category ? `${step.step}:${step.category}` : step.step, step.usd);
    }
    if (record.postId && countsTowardsArticle(record)) {
      const article = articles.get(record.postId) ?? { postId: record.postId, runs: 0, usd: 0, visionUsd: 0 };
      article.runs += 1;
      article.usd += record.totalUsd;
      article.visionUsd += record.visionUsd;
      article.workSlug ??= record.workSlug;
      articles.set(record.postId, article);
    }
  }

  return {
    runs: records.length,
    usd: records.reduce((sum, r) => sum + r.totalUsd, 0),
    visionUsd: records.reduce((sum, r) => sum + r.visionUsd, 0),
    byMode: [...byMode.values()].sort(byCost),
    byStep: [...byStep.values()].sort(byCost),
    articles: [...articles.values()].sort(byCost),
  };
}

const yen = (usd: number) => `¥${toJpy(usd).toFixed(1)}`;
const dollars = (usd: number) => `$${usd.toFixed(4)}`;
const money = (usd: number) => `${yen(usd)} (${dollars(usd)})`;

const MODE_LABEL: Record<RunMode, string> = {
  create: '記事の作成',
  update: '記事の更新',
  'dry-run': 'dry-run (--local を含む)',
  local: '画像だけ R2 へ (--upload-images)',
};

/** The report as lines of text (estimates: tokens times the price table, at the table's JPY rate) */
export function formatCostReport(title: string, report: CostReport): string[] {
  const lines = [
    `## ${title}`,
    `実行 ${report.runs} 回 · 合計 ${money(report.usd)} · うち Vision ${money(report.visionUsd)}`,
  ];
  if (report.runs === 0) return lines;
  lines.push('', '### 実行の種類ごと');
  for (const line of report.byMode) {
    lines.push(`- ${MODE_LABEL[line.key as RunMode] ?? line.key}: ${line.runs} 回 · ${money(line.usd)}`);
  }
  lines.push('', '### step ごと (Vision はカテゴリごと)');
  for (const line of report.byStep) lines.push(`- ${line.key}: ${line.runs} 回 · ${money(line.usd)}`);
  if (report.articles.length > 0) {
    lines.push('', '### 記事ごと (作成と更新だけ。dry-run とローカル保存は含めない)');
    for (const a of report.articles) {
      lines.push(
        `- ${a.postId}${a.workSlug ? ` (${a.workSlug})` : ''}: ${a.runs} 回 · ${money(a.usd)} · うち Vision ${money(a.visionUsd)}`
      );
    }
  }
  return lines;
}

/**
 * One line per run, oldest first, with its Vision share: what one article (`--post-id`) or one source page
 * (`--url`) cost run by run. Runs that make no article (dry runs, local saves) are listed and marked
 */
export function formatRunLines(records: readonly RunCostRecord[]): string[] {
  return records.map(r => {
    const note = countsTowardsArticle(r) ? '' : ' (記事の費用に含めない)';
    const post = r.postId ? ` ${r.postId}` : '';
    return `- ${r.at.toISOString()} ${r.mode} ${r.outcome}${post}: ${yen(r.totalUsd)} · うち Vision ${yen(r.visionUsd)}${note}`;
  });
}
