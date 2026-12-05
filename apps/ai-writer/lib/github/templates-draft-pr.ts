/**
 * templates (private) に、一覧に無い作品・会場の下書きの PR を作る (Layer 2、2026-12-06)。
 *
 * GitHub App (templates の Contents と Pull requests を Read and write) の installation token で動く。
 * Octokit は呼び出し元が渡す (`templates-app-client.ts`)。
 *
 * - main の今のファイルと、開いている別の下書きの PR (ブランチが `DRAFT_BRANCH_PREFIX` で始まる) のファイルを読む。
 *   自動生成の辞書は下書きでは変えないので、main からだけ読む (650KB ほどあり、PR ごとに読むと重い)
 * - この記事の下書きのブランチを決める (`resolveDraftBranch`)。PR が開いていれば、そのブランチにコミットを足す
 *   (記事 PR ごとに 1 本)。人が閉じた (マージしていない) PR があれば、ブランチが消されていても作らない (BOSS が閉じた
 *   下書きを作り直さないため)。マージ済みの PR のブランチは使い終わった物として、番号を付けた次のブランチ (`-2` …) を見る
 *   (下書きをマージした後に、記事の作り直しで新しい物が見つかった時)
 * - 新しく作る時は 1 つのコミットで書き、ブランチを作り、PR を作る。ブランチだけが残っていて PR が 1 本も無い
 *   (前の実行が PR を作る前に失敗した) 時は、そのブランチの先頭に今回の中身をコミットしてから PR を作る
 *   (前の実行の中身のままだと、今回見つけた物が差分に入らず、PR の本文と食い違うため)
 * - 重なりの除外は、読んだ時点の main と開いている下書きに対して行う。同時に動いた 2 つの実行が同じ物を別の下書きに
 *   足すことはありうる (2 本目をマージする時に、templates の検証が重なりを止める)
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

const REPO = { owner: TEMPLATES_REPO.owner, repo: TEMPLATES_REPO.repo } as const;

async function readFile(octokit: Octokit, path: string, ref: string): Promise<string> {
  const { data } = await octokit.rest.repos.getContent({ ...REPO, path, ref });
  if (Array.isArray(data) || data.type !== 'file' || typeof data.content !== 'string') {
    throw new Error(`templates の ${path} (${ref}) がファイルではありません`);
  }
  // 1MB を超えると content が空 (encoding: none) で返る。空の辞書として扱うと、重なりの除外が黙って効かなくなる
  if (data.encoding !== 'base64') throw new Error(`templates の ${path} (${ref}) を読めません (encoding: ${data.encoding})`);
  return Buffer.from(data.content, 'base64').toString('utf8');
}

/** 下書きの PR の head の、足し先の 3 つのファイル (自動生成の辞書は下書きでは変えないので読まない) */
export async function readDraftTargets(octokit: Octokit, ref: string): Promise<DraftFiles> {
  return {
    titles: await readFile(octokit, DRAFT_FILE_PATHS.titles, ref),
    generatedTitles: '',
    venues: await readFile(octokit, DRAFT_FILE_PATHS.venues, ref),
    brands: await readFile(octokit, DRAFT_FILE_PATHS.brands, ref),
  };
}

/** main の commit の、下書きの足し先のファイルと自動生成の辞書を読む */
export async function readDraftFiles(octokit: Octokit, ref: string): Promise<DraftFiles> {
  return { ...(await readDraftTargets(octokit, ref)), generatedTitles: await readFile(octokit, DRAFT_FILE_PATHS.generatedTitles, ref) };
}

/**
 * 開いている別の下書きの PR の head のファイル (同じ物を 2 本の PR で足さないため)。`exceptBranch` (この記事の
 * ブランチ) は除く。1 本ずつ順に読む (GitHub は同時のリクエストを避けるよう勧めている)
 */
export async function listOpenDraftFiles(octokit: Octokit, exceptBranch: string): Promise<DraftFiles[]> {
  const pulls = await octokit.paginate(octokit.rest.pulls.list, { ...REPO, state: 'open', base: TEMPLATES_REPO.base, per_page: 100 });
  const drafts = pulls.filter((pull) => pull.head.ref.startsWith(DRAFT_BRANCH_PREFIX) && pull.head.ref !== exceptBranch);
  const result: DraftFiles[] = [];
  for (const pull of drafts) result.push(await readDraftTargets(octokit, pull.head.sha));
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

/** 作った PR */
export interface DraftPrResult {
  number: number;
  url: string;
}

/** この記事の、開いている下書きの PR */
export interface OpenDraftPr {
  number: number;
  url: string;
  headSha: string;
  body: string;
}

function isStatus(error: unknown, status: number): boolean {
  return typeof error === 'object' && error !== null && (error as { status?: unknown }).status === status;
}

export async function getBaseSha(octokit: Octokit): Promise<string> {
  const { data } = await octokit.rest.git.getRef({ ...REPO, ref: `heads/${TEMPLATES_REPO.base}` });
  return data.object.sha;
}

async function listPrs(octokit: Octokit, branch: string, state: 'open' | 'closed') {
  const { data } = await octokit.rest.pulls.list({ ...REPO, state, head: `${TEMPLATES_REPO.owner}:${branch}` });
  return data;
}

/** この記事のブランチの、開いている PR (前の実行で作った物) */
export async function findOpenDraftPr(octokit: Octokit, branch: string): Promise<OpenDraftPr | null> {
  const pull = (await listPrs(octokit, branch, 'open'))[0];
  return pull ? { number: pull.number, url: pull.html_url, headSha: pull.head.sha, body: pull.body ?? '' } : null;
}

export type DraftBranch =
  /** この記事の PR が開いている */
  | { kind: 'open'; branch: string; pr: OpenDraftPr }
  /** この記事の PR を人が閉じた (マージしていない) */
  | { kind: 'closed-before'; branch: string }
  /** このブランチで新しく作れる */
  | { kind: 'free'; branch: string };

/** マージ済みの下書きが続いても止まるように、番号の上限を置く */
const MAX_DRAFT_BRANCHES = 20;

/** この記事の下書きのブランチを決める。`baseBranch` から順に、マージ済みの PR しか無いブランチは飛ばす */
export async function resolveDraftBranch(octokit: Octokit, baseBranch: string): Promise<DraftBranch> {
  for (let n = 1; n <= MAX_DRAFT_BRANCHES; n += 1) {
    const branch = n === 1 ? baseBranch : `${baseBranch}-${n}`;
    const pr = await findOpenDraftPr(octokit, branch);
    if (pr) return { kind: 'open', branch, pr };
    const closed = await listPrs(octokit, branch, 'closed');
    if (closed.some((pull) => pull.merged_at === null)) return { kind: 'closed-before', branch };
    if (closed.length === 0) return { kind: 'free', branch };
  }
  throw new Error(`この記事の下書きのブランチが ${MAX_DRAFT_BRANCHES} 本ともマージ済みです (${baseBranch})`);
}

/** ブランチの先頭の commit (ブランチが無ければ null) */
async function branchHead(octokit: Octokit, branch: string): Promise<string | null> {
  try {
    const { data } = await octokit.rest.git.getRef({ ...REPO, ref: `heads/${branch}` });
    return data.object.sha;
  } catch (error) {
    if (isStatus(error, 404)) return null;
    throw error;
  }
}

async function openPr(octokit: Octokit, params: CreateDraftPrParams): Promise<DraftPrResult> {
  try {
    const { data: pull } = await octokit.rest.pulls.create({
      ...REPO,
      head: params.branch,
      base: TEMPLATES_REPO.base,
      title: params.title,
      body: params.body,
    });
    return { number: pull.number, url: pull.html_url };
  } catch (error) {
    // 5xx の後の送り直しで、最初の送信が PR を作っていた時は 422 になる。その PR を返す
    const created = isStatus(error, 422) ? await findOpenDraftPr(octokit, params.branch) : null;
    if (created === null) throw error;
    return { number: created.number, url: created.url };
  }
}

/** 中身を parent の上に 1 つのコミットにする */
async function commitFiles(octokit: Octokit, parentSha: string, files: Record<string, string>, message: string): Promise<string> {
  const { data: parent } = await octokit.rest.git.getCommit({ ...REPO, commit_sha: parentSha });
  const { data: tree } = await octokit.rest.git.createTree({
    ...REPO,
    base_tree: parent.tree.sha,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644' as const, type: 'blob' as const, content })),
  });
  const { data: commit } = await octokit.rest.git.createCommit({ ...REPO, message, tree: tree.sha, parents: [parentSha] });
  return commit.sha;
}

/**
 * この記事の開いている下書きの PR に、新しく見つけた物をコミットで足し、PR の本文に追記する。
 * ブランチは早送りだけで動かす (force しない。読んだ後に人が PR にコミットを足していれば、head が変わっていて失敗する。
 * その実行は失敗として記事 PR の本文と Sentry に出るが、次の実行が新しい head の上に足し直す)
 */
export async function appendToDraftPr(
  octokit: Octokit,
  pr: OpenDraftPr,
  params: Pick<CreateDraftPrParams, 'branch' | 'files' | 'commitMessage'> & { bodyAppendix: string },
): Promise<void> {
  const sha = await commitFiles(octokit, pr.headSha, params.files, params.commitMessage);
  await octokit.rest.git.updateRef({ ...REPO, ref: `heads/${params.branch}`, sha, force: false });
  // 本文の追記は、できなくても下書きは足せている (次の実行では足した物を除くので、本文を直す機会は無い。警告だけ残す)
  try {
    await octokit.rest.pulls.update({ ...REPO, pull_number: pr.number, body: `${pr.body}\n\n${params.bodyAppendix}` });
  } catch (error) {
    console.warn(`[masters-draft] 下書きの PR #${pr.number} の本文に追記できなかった:`, error instanceof Error ? error.message : error);
  }
}

/** `resolveDraftBranch` が free を返したブランチで、下書きの PR を作る */
export async function createDraftPr(octokit: Octokit, params: CreateDraftPrParams): Promise<DraftPrResult> {
  // 前の実行がブランチを作った後、PR を作る前に失敗した。今回の中身をその先頭にコミットしてから PR を作る
  const leftover = await branchHead(octokit, params.branch);
  if (leftover !== null) {
    const sha = await commitFiles(octokit, leftover, params.files, params.commitMessage);
    await octokit.rest.git.updateRef({ ...REPO, ref: `heads/${params.branch}`, sha, force: false });
    return openPr(octokit, params);
  }

  const commitSha = await commitFiles(octokit, params.baseSha, params.files, params.commitMessage);
  try {
    await octokit.rest.git.createRef({ ...REPO, ref: `refs/heads/${params.branch}`, sha: commitSha });
  } catch (error) {
    // 5xx の後の送り直し (plugin-retry) で、最初の送信がブランチを作っていた時は 422 になる。そのブランチで PR を作る
    if (!isStatus(error, 422) || (await branchHead(octokit, params.branch)) === null) throw error;
  }
  return openPr(octokit, params);
}
