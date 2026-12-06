/**
 * Prints what the AI Writer runs cost (estimates stored by every run, `lib/ai/cost/run-cost.ts`).
 *
 * Usage:
 *   pnpm cost:report                    # this month (Japan time)
 *   pnpm cost:report --month 2026-12    # a month
 *   pnpm cost:report --post-id <id>     # one article: its creation and updates (dry runs are listed, not counted)
 *
 * Reads Firestore only.
 */
import { config } from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Local runs read .env.local (no override, so inline env wins)
config({ path: resolve(__dirname, '../.env.local') });

import { formatCostReport, summarizeRunCosts } from '../lib/ai/cost/cost-report';
import { countsTowardsArticle, jstMonthKey, toJpy } from '../lib/ai/cost/run-cost-record';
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

async function main(): Promise<void> {
  const store = new RunCostStore(getAdminDb());
  const postId = argValue('--post-id');

  if (postId) {
    const records = await store.listPost(postId);
    const counted = records.filter(countsTowardsArticle);
    console.log(formatCostReport(`記事 ${postId} の費用 (見積り)`, summarizeRunCosts(counted)).join('\n'));
    console.log('\n### 実行ごと');
    for (const r of records) {
      const note = countsTowardsArticle(r) ? '' : ' (記事の費用に含めない)';
      console.log(`- ${r.at.toISOString()} ${r.mode} ${r.outcome}: ¥${toJpy(r.totalUsd).toFixed(1)}${note}`);
    }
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
