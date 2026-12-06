/**
 * Prints what the AI Writer runs cost (estimates stored by every run, `lib/ai/cost/run-cost.ts`).
 *
 * Usage:
 *   pnpm cost:report                    # this month (Japan time)
 *   pnpm cost:report --month 2026-12    # a month
 *   pnpm cost:report --post-id <id>     # one article: its creation and updates (dry runs are listed, not counted)
 *   pnpm cost:report --url <URL>        # one source page: every run given this URL, the same way
 *
 * Reads Firestore only.
 */
import { config } from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Local runs read .env.local (no override, so inline env wins)
config({ path: resolve(__dirname, '../.env.local') });

import { formatCostReport, formatRunLines, summarizeRunCosts } from '../lib/ai/cost/cost-report';
import { countsTowardsArticle, jstMonthKey, type RunCostRecord } from '../lib/ai/cost/run-cost-record';
import { RunCostStore } from '../lib/ai/cost/run-cost-store';
import { getAdminDb } from '../lib/firebase/admin';

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  // A flag without its value must not fall back to this month's report (it would read as the article's cost)
  if (!value || value.startsWith('--')) throw new Error(`${name} の値を指定してください`);
  return value;
}

/** The article's total (creation and updates only) and every run, dry runs included */
function printRuns(title: string, records: readonly RunCostRecord[]): void {
  if (records.length === 0) {
    console.log(`${title}: 記録がありません (URL は実行に渡した形のまま、末尾の / や http・https も同じに書く)`);
    return;
  }
  console.log(formatCostReport(title, summarizeRunCosts(records.filter(countsTowardsArticle))).join('\n'));
  console.log('\n### 実行ごと');
  console.log(formatRunLines(records).join('\n'));
}

async function main(): Promise<void> {
  const store = new RunCostStore(getAdminDb());
  const postId = argValue('--post-id');
  const url = argValue('--url');
  if (postId && url) throw new Error('--post-id と --url は一緒に指定できません');

  if (postId) {
    printRuns(`記事 ${postId} の費用 (見積り)`, await store.listPost(postId));
    return;
  }
  if (url) {
    printRuns(`${url} の費用 (見積り。合計は作成と更新だけ)`, await store.listSource(url));
    return;
  }

  const month = argValue('--month') ?? jstMonthKey(new Date());
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error(`--month は YYYY-MM で指定してください: ${month}`);
  const records = await store.listMonth(month);
  console.log(formatCostReport(`${month} の費用 (見積り)`, summarizeRunCosts(records)).join('\n'));
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
