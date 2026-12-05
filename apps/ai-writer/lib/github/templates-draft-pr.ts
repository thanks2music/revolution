/**
 * templates (private) に、一覧に無い作品・会場の下書きの PR を作る (Layer 2、2026-12-06)。
 *
 * GitHub App (templates の Contents と Pull requests を Read and write) の installation token で動く。
 * Octokit は呼び出し元が渡す (`templates-app-client.ts`)。
 *
 * - main の今のファイルと、開いている別の下書きの PR (ブランチが `DRAFT_BRANCH_PREFIX` で始まる) のファイルを読む。
 *   自動生成の辞書は下書きでは変えないので、main からだけ読む (650KB ほどあり、PR ごとに読むと重い)
 * - 1 つのコミットで書き、ブランチを作り、PR を作る。この記事のブランチの PR が開いていれば、それを返す。
 *   この記事のブランチの PR が前に閉じられていれば作らない (BOSS が閉じた下書きを作り直さないため)。
 *   ブランチだけが残っていて PR が 1 本も無い (前の実行が PR を作る前に失敗した) 時は、そのブランチから PR だけを作る
 *
 * Slack には送らない (入口が 1 実行 1 通で送る)。
 */
import type { Octokit } from '@octokit/rest';

import { DRAFT_FILE_PATHS, type DraftFiles } from '../masters-draft/build-masters-draft';

export const TEMPLATES_REPO = {
  // 記事の repo と同じ owner (GITHUB_OWNER は Job に渡している既存の env。client.ts の REPO_CONFIG と同じ既定値)
  owner: process.env.GITHUB_OWNER || 'thanks2music',
  repo: 'revolution-templates',
  base: 'main',
} as const;

export const DRAFT_BRANCH_PREFIX = 'masters-draft/';

function repoOf(): { owner: string; repo: string } {
  return { owner: TEMPLATES_REPO.owner, repo: TEMPLATES_REPO.repo };
}

async function readFile(octokit: Octokit, path: string, ref: string): Promise<string> {
  const { data } = await octokit.rest.repos.getContent({ ...repoOf(), path, ref });
  if (Array.isArray(data) || data.type !== 'file' || typeof data.content !== 'string') {
    throw new Error(`templates の ${path} (${ref}) がファイルではありません`);
  }
  // 1MB を超えると content が空 (encoding: none) で返る。空の辞書として扱うと、重なりの除外が黙って効かなくなる
  if (data.encoding !== 'base64') throw new Error(`templates の ${path} (${ref}) を読めません (encoding: ${data.encoding})`);
  return Buffer.from(data.content, 'base64').toString('utf8');
}

/** main の commit の、下書きの足し先のファイル (と自動生成の辞書) を読む */
export async function readDraftFiles(octokit: Octokit, ref: string): Promise<DraftFiles> {
  return {
    titles: await readFile(octokit, DRAFT_FILE_PATHS.titles, ref),
    generatedTitles: await readFile(octokit, DRAFT_FILE_PATHS.generatedTitles, ref),
    venues: await readFile(octokit, DRAFT_FILE_PATHS.venues, ref),
    brands: await readFile(octokit, DRAFT_FILE_PATHS.brands, ref),
  };
}

/**
 * 開いている別の下書きの PR の head のファイル (同じ物を 2 本の PR で足さないため)。`exceptBranch` (この記事の
 * ブランチ) は除く。読むのは足し先の 3 つだけで、1 本ずつ順に読む (GitHub は同時のリクエストを避けるよう勧めている)
 */
export async function listOpenDraftFiles(octokit: Octokit, exceptBranch: string): Promise<DraftFiles[]> {
  const pulls = await octokit.paginate(octokit.rest.pulls.list, { ...repoOf(), state: 'open', base: TEMPLATES_REPO.base, per_page: 100 });
  const drafts = pulls.filter((pull) => pull.head.ref.startsWith(DRAFT_BRANCH_PREFIX) && pull.head.ref !== exceptBranch);
  const result: DraftFiles[] = [];
  for (const pull of drafts) {
    result.push({
      titles: await readFile(octokit, DRAFT_FILE_PATHS.titles, pull.head.sha),
      generatedTitles: '',
      venues: await readFile(octokit, DRAFT_FILE_PATHS.venues, pull.head.sha),
      brands: await readFile(octokit, DRAFT_FILE_PATHS.brands, pull.head.sha),
    });
  }
  return result;
}

export interface CreateDraftPrParams {
  branch: string;
  title: string;
  body: string;
  commitMessage: string;
  /** repo 内のパス → 新しい中身 */
  files: Record<string, string>;
  /** 中身を読んだ main の commit (この上にコミットする) */
  baseSha: string;
}

export type DraftPrResult =
  /** 作った PR (existing: 前の実行で作った、開いている PR を返した時 true) */
  | { kind: 'opened'; number: number; url: string; existing: boolean }
  /** この記事のブランチの PR が前に閉じられている */
  | { kind: 'closed-before'; branch: string };

function isStatus(error: unknown, status: number): boolean {
  return typeof error === 'object' && error !== null && (error as { status?: unknown }).status === status;
}

export async function getBaseSha(octokit: Octokit): Promise<string> {
  const { data } = await octokit.rest.git.getRef({ ...repoOf(), ref: `heads/${TEMPLATES_REPO.base}` });
  return data.object.sha;
}

async function listPrs(octokit: Octokit, branch: string, state: 'open' | 'closed') {
  const { data } = await octokit.rest.pulls.list({ ...repoOf(), state, head: `${TEMPLATES_REPO.owner}:${branch}` });
  return data;
}

/** この記事のブランチの、開いている PR (前の実行で作った物) */
export async function findOpenDraftPr(octokit: Octokit, branch: string): Promise<DraftPrResult | null> {
  const pull = (await listPrs(octokit, branch, 'open'))[0];
  return pull ? { kind: 'opened', number: pull.number, url: pull.html_url, existing: true } : null;
}

async function branchExists(octokit: Octokit, branch: string): Promise<boolean> {
  try {
    await octokit.rest.git.getRef({ ...repoOf(), ref: `heads/${branch}` });
    return true;
  } catch (error) {
    if (isStatus(error, 404)) return false;
    throw error;
  }
}

async function openPr(octokit: Octokit, params: CreateDraftPrParams): Promise<DraftPrResult> {
  const { data: pull } = await octokit.rest.pulls.create({
    ...repoOf(),
    head: params.branch,
    base: TEMPLATES_REPO.base,
    title: params.title,
    body: params.body,
  });
  return { kind: 'opened', number: pull.number, url: pull.html_url, existing: false };
}

export async function createDraftPr(octokit: Octokit, params: CreateDraftPrParams): Promise<DraftPrResult> {
  const existing = await findOpenDraftPr(octokit, params.branch);
  if (existing) return existing;
  if (await branchExists(octokit, params.branch)) {
    if ((await listPrs(octokit, params.branch, 'closed')).length > 0) return { kind: 'closed-before', branch: params.branch };
    // 前の実行がブランチを作った後、PR を作る前に失敗した
    return openPr(octokit, params);
  }

  const { data: baseCommit } = await octokit.rest.git.getCommit({ ...repoOf(), commit_sha: params.baseSha });
  const { data: tree } = await octokit.rest.git.createTree({
    ...repoOf(),
    base_tree: baseCommit.tree.sha,
    tree: Object.entries(params.files).map(([path, content]) => ({ path, mode: '100644' as const, type: 'blob' as const, content })),
  });
  const { data: commit } = await octokit.rest.git.createCommit({
    ...repoOf(),
    message: params.commitMessage,
    tree: tree.sha,
    parents: [params.baseSha],
  });
  try {
    await octokit.rest.git.createRef({ ...repoOf(), ref: `refs/heads/${params.branch}`, sha: commit.sha });
  } catch (error) {
    // 5xx の後の送り直し (plugin-retry) で、最初の送信がブランチを作っていた時は 422 になる。そのブランチで PR を作る
    if (!isStatus(error, 422) || !(await branchExists(octokit, params.branch))) throw error;
  }
  return openPr(octokit, params);
}
