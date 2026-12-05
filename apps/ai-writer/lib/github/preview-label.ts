/**
 * 記事 PR に `preview` のラベルを付ける。
 *
 * このラベルが付いた PR だけ、`.github/workflows/vercel-preview.yml` が frontend の Preview を作る。
 * 記事 PR の Preview は必ず見るので、PR を作った直後に AI Writer が付ける。
 * PR を作ったのと同じ PAT で付ける (workflow の GITHUB_TOKEN で付けると、`labeled` の event で
 * 別の workflow が起動しない)。
 *
 * 付けられなくても PR の作成は失敗にしない (記事 PR はできている。ラベルは人が後から付けられる)。
 */
import { REPO_CONFIG, type createGitHubClient } from './client';
import { Sentry } from '../observability/sentry';

/** vercel-preview.yml が見るラベルの名前 */
export const PREVIEW_LABEL = 'preview';

type GitHubClient = Awaited<ReturnType<typeof createGitHubClient>>;

/** PR に `preview` のラベルを付ける。失敗しても投げない (ログと Sentry に残す) */
export async function addPreviewLabel(octokit: Pick<GitHubClient, 'issues'>, prNumber: number): Promise<void> {
  try {
    await octokit.issues.addLabels({
      owner: REPO_CONFIG.owner,
      repo: REPO_CONFIG.repo,
      issue_number: prNumber,
      labels: [PREVIEW_LABEL],
    });
    console.log(`  ✅ Label added: ${PREVIEW_LABEL}`);
  } catch (error) {
    const status = (error as { status?: number } | null)?.status;
    console.error(
      `[GitHub] PR #${prNumber} に ${PREVIEW_LABEL} のラベルを付けられませんでした (status: ${status ?? 'unknown'})。手で付けてください`,
    );
    // ⚠️ `pnpm debug:mdx` (tsx) では Sentry が初期化されないため no-op。気づきは上の console.error に頼る
    Sentry.captureMessage('Preview label not added', {
      level: 'warning',
      fingerprint: ['preview-label-not-added', String(status ?? 'unknown')],
      extra: { prNumber, status },
    });
  }
}
