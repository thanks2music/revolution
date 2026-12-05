/**
 * templates の下書きの PR (Layer 2) のテストで使う、偽の Octokit。
 *
 * 使う API (contents・git・pulls) の応答の形だけを返す契約の fake。GitHub の状態 (開いている PR・閉じた PR・
 * ブランチ・ファイルの中身) を options で決め、呼び出しを記録する。
 */
import { jest } from '@jest/globals';
import type { Octokit } from '@octokit/rest';

import { DRAFT_FILE_PATHS, type DraftFiles } from '@/lib/masters-draft/build-masters-draft';

export interface FakePull {
  number: number;
  html_url: string;
  head: { ref: string; sha: string };
  /** 閉じた PR のうち、マージ済みの物だけに日時を入れる (既定は null = 人が閉じた) */
  merged_at?: string | null;
}

export interface FakeTemplatesOptions {
  /** main の commit (`main-sha`) のファイル */
  files: DraftFiles;
  openPulls?: FakePull[];
  closedPulls?: FakePull[];
  /** ref (commit) → ファイルの中身 (無ければ files) */
  filesByRef?: Record<string, DraftFiles>;
  /** main 以外に、もうあるブランチ */
  branches?: string[];
  /** createRef が投げる例外 (投げた後もブランチは作られたことにするなら createRefCreates: true) */
  createRefError?: Error;
  createRefCreates?: boolean;
  /** getContent が encoding: none (1MB 超) を返すパス */
  tooLargePaths?: string[];
  /** pulls.create が投げる例外 (投げた後も PR が作られたことにするなら createPullCreates: true) */
  createPullError?: Error;
  createPullCreates?: boolean;
  /** pulls.update (本文の追記) が投げる例外 */
  updatePullError?: Error;
}

export function fakeTemplatesOctokit(options: FakeTemplatesOptions) {
  const branches = new Set(options.branches ?? []);
  const open = [...(options.openPulls ?? [])];
  const closed = (options.closedPulls ?? []).map((pull) => ({ merged_at: null, ...pull }));
  const calls = {
    getContent: jest.fn(async ({ path, ref }: { path: string; ref: string }) => {
      if (options.tooLargePaths?.includes(path)) return { data: { type: 'file', content: '', encoding: 'none' } };
      const files = options.filesByRef?.[ref] ?? options.files;
      const key = (Object.keys(DRAFT_FILE_PATHS) as Array<keyof DraftFiles>).find((k) => DRAFT_FILE_PATHS[k] === path)!;
      return { data: { type: 'file', content: Buffer.from(files[key]).toString('base64'), encoding: 'base64' } };
    }),
    createTree: jest.fn(async (params: { tree: Array<{ path: string; content: string }> }) => ({ data: { sha: 'tree-sha', params } })),
    createRef: jest.fn(async ({ ref }: { ref: string; sha: string }) => {
      const branch = ref.replace('refs/heads/', '');
      if (options.createRefError) {
        if (options.createRefCreates) branches.add(branch);
        throw options.createRefError;
      }
      branches.add(branch);
      return { data: {} };
    }),
    createPull: jest.fn(async ({ head }: { head: string; title: string; body: string }) => {
      const created = { number: 42, html_url: 'https://github.com/owner/templates/pull/42', head: { ref: head, sha: 'commit-sha' } };
      if (options.createPullError) {
        if (options.createPullCreates) open.push(created);
        throw options.createPullError;
      }
      return { data: created };
    }),
    updateRef: jest.fn(async (_params: { ref: string; sha: string; force: boolean }) => ({ data: {} })),
    updatePull: jest.fn(async (_params: { pull_number: number; body: string }) => {
      if (options.updatePullError) throw options.updatePullError;
      return { data: {} };
    }),
  };
  const byHead = (pulls: FakePull[], head?: string) => (head ? pulls.filter((pull) => head.endsWith(`:${pull.head.ref}`)) : pulls);
  const octokit = {
    paginate: async (_fn: unknown, _params: unknown) => open,
    rest: {
      repos: { getContent: calls.getContent },
      pulls: {
        list: async ({ head, state }: { head?: string; state: 'open' | 'closed' }) => ({
          data: byHead(state === 'closed' ? closed : open, head),
        }),
        create: calls.createPull,
        update: calls.updatePull,
      },
      git: {
        getRef: async ({ ref }: { ref: string }) => {
          if (ref === 'heads/main') return { data: { object: { sha: 'main-sha' } } };
          if (branches.has(ref.replace('heads/', ''))) return { data: { object: { sha: 'branch-sha' } } };
          throw Object.assign(new Error('Not Found'), { status: 404 });
        },
        getCommit: async () => ({ data: { tree: { sha: 'base-tree' } } }),
        createTree: calls.createTree,
        createCommit: async () => ({ data: { sha: 'commit-sha' } }),
        createRef: calls.createRef,
        updateRef: calls.updateRef,
      },
    },
  };
  return { octokit: octokit as unknown as Octokit, calls };
}
