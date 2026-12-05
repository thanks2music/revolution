/**
 * templates (private) に、一覧に無い作品・会場の下書きの PR を作る (Layer 2、2026-12-06)。
 *
 * GitHub App (templates の Contents と Pull requests を Read and write) の installation token で動く。
 * Octokit は呼び出し元が渡す (`templates-app-client.ts`)。
 *
 * - main の今のファイルと、開いている下書きの PR (ブランチが `DRAFT_BRANCH_PREFIX` で始まる) のファイルを読む
 * - 1 つのコミットで書き、ブランチを作り、PR を作る。同じブランチの PR が開いていれば、それを返す。
 *   ブランチだけが残っている (PR は閉じられた) 時は作らない (BOSS が閉じた下書きを作り直さないため)
 *
 * Slack には送らない (入口が 1 実行 1 通で送る)。
 */
import type { Octokit } from '@octokit/rest';

import { DRAFT_FILE_PATHS, type DraftFiles } from '../masters-draft/build-masters-draft';

export const TEMPLATES_REPO = {
  owner: process.env.TEMPLATES_REPO_OWNER || 'thanks2music',
  repo: process.env.TEMPLATES_REPO_NAME || 'revolution-templates',
  base: 'main',
} as const;

export const DRAFT_BRANCH_PREFIX = 'masters-draft/';

type DraftFileKey = keyof DraftFiles;

async function readFile(octokit: Octokit, path: string, ref: string): Promise<string> {
  const { data } = await octokit.rest.repos.getContent({ ...repoOf(), path, ref });
  if (Array.isArray(data) || data.type !== 'file' || typeof data.content !== 'string') {
    throw new Error(`templates の ${path} (${ref}) がファイルではありません`);
  }
  return Buffer.from(data.content, 'base64').toString('utf8');
}

function repoOf(): { owner: string; repo: string } {
  return { owner: TEMPLATES_REPO.owner, repo: TEMPLATES_REPO.repo };
}

/** ref (ブランチか commit) の下書きの足し先のファイルを読む */
export async function readDraftFiles(octokit: Octokit, ref: string): Promise<DraftFiles> {
  const keys = Object.keys(DRAFT_FILE_PATHS) as DraftFileKey[];
  const texts = await Promise.all(keys.map((key) => readFile(octokit, DRAFT_FILE_PATHS[key], ref)));
  return Object.fromEntries(keys.map((key, i) => [key, texts[i]!])) as unknown as DraftFiles;
}

/** 開いている下書きの PR の head のファイル (同じ物を 2 本の PR で足さないため) */
export async function listOpenDraftFiles(octokit: Octokit): Promise<DraftFiles[]> {
  const pulls = await octokit.paginate(octokit.rest.pulls.list, { ...repoOf(), state: 'open', base: TEMPLATES_REPO.base, per_page: 100 });
  const drafts = pulls.filter((pull) => pull.head.ref.startsWith(DRAFT_BRANCH_PREFIX));
  return Promise.all(drafts.map((pull) => readDraftFiles(octokit, pull.head.sha)));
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
  /** 同じブランチが残っていて、その PR は閉じられている */
  | { kind: 'closed-before'; branch: string };

function isStatus(error: unknown, status: number): boolean {
  return typeof error === 'object' && error !== null && (error as { status?: unknown }).status === status;
}

export async function getBaseSha(octokit: Octokit): Promise<string> {
  const { data } = await octokit.rest.git.getRef({ ...repoOf(), ref: `heads/${TEMPLATES_REPO.base}` });
  return data.object.sha;
}

async function findOpenPr(octokit: Octokit, branch: string): Promise<DraftPrResult | null> {
  const { data } = await octokit.rest.pulls.list({ ...repoOf(), state: 'open', head: `${TEMPLATES_REPO.owner}:${branch}` });
  const pull = data[0];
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

export async function createDraftPr(octokit: Octokit, params: CreateDraftPrParams): Promise<DraftPrResult> {
  const existing = await findOpenPr(octokit, params.branch);
  if (existing) return existing;
  if (await branchExists(octokit, params.branch)) return { kind: 'closed-before', branch: params.branch };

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
  await octokit.rest.git.createRef({ ...repoOf(), ref: `refs/heads/${params.branch}`, sha: commit.sha });
  const { data: pull } = await octokit.rest.pulls.create({
    ...repoOf(),
    head: params.branch,
    base: TEMPLATES_REPO.base,
    title: params.title,
    body: params.body,
  });
  return { kind: 'opened', number: pull.number, url: pull.html_url, existing: false };
}
