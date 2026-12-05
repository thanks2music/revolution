/**
 * runMastersDraft (Layer 2): 下書きを作り、templates に PR を出す。GitHub は偽の Octokit に差し替える
 *
 * 偽の Octokit は、使う API (contents・git・pulls) の応答の形だけを返す契約の fake。
 * YAML は架空の作品・会場の fixture。
 */
import { describe, expect, it, jest } from '@jest/globals';
import type { Octokit } from '@octokit/rest';

import { DRAFT_FILE_PATHS, type DraftFiles } from '@/lib/masters-draft/build-masters-draft';
import type { UnknownMasters } from '@/lib/masters-draft/find-unknown-masters';
import {
  describeMastersDraftForArticlePr,
  runMastersDraft,
  type RunMastersDraftParams,
} from '@/lib/masters-draft/run-masters-draft';

const FILES: DraftFiles = {
  titles: 'titles:\n  "既存作品":\n    slug: existing-work\n',
  generatedTitles: 'titles: {}\n',
  venues: 'venues:\n  "テストカフェ 駅前店":\n    slug: test-cafe-ekimae\n',
  brands: 'brand_slugs:\n  "テストカフェ": test-cafe\n',
};

const UNKNOWN: UnknownMasters = {
  works: [{ name: '新しい作品', articleSlug: 'llm-new-work' }],
  venues: [{ label: 'テストカフェ 港店', name: 'テストカフェ 港店', brand: { kind: 'known', name: 'テストカフェ', slug: 'test-cafe' }, location: '港店', prefecture: '東京都' }],
  unpairedSlugs: [],
};

const CONTEXT = { eventType: 'collabo-cafe', postId: '01testpost', articleTitle: '架空作品 × テストカフェ', date: '2026-12-06' };

interface FakeOptions {
  openPulls?: Array<{ number: number; html_url: string; head: { ref: string; sha: string } }>;
  /** ref → ファイルの中身 (無ければ FILES) */
  filesByRef?: Record<string, DraftFiles>;
  branchExists?: boolean;
  createRefError?: Error;
}

function fakeOctokit(options: FakeOptions = {}) {
  const pulls = options.openPulls ?? [];
  const calls = {
    createTree: jest.fn(async (params: { tree: Array<{ path: string; content: string }> }) => ({ data: { sha: 'tree-sha', params } })),
    createRef: jest.fn(async (_params: { ref: string; sha: string }) => {
      if (options.createRefError) throw options.createRefError;
      return { data: {} };
    }),
    createPull: jest.fn(async (_params: { head: string; title: string; body: string }) => ({
      data: { number: 42, html_url: 'https://github.com/owner/templates/pull/42' },
    })),
  };
  const octokit = {
    paginate: async (_fn: unknown, _params: unknown) => pulls,
    rest: {
      repos: {
        getContent: async ({ path, ref }: { path: string; ref: string }) => {
          const files = options.filesByRef?.[ref] ?? FILES;
          const key = (Object.keys(DRAFT_FILE_PATHS) as Array<keyof DraftFiles>).find((k) => DRAFT_FILE_PATHS[k] === path)!;
          return { data: { type: 'file', content: Buffer.from(files[key]).toString('base64') } };
        },
      },
      pulls: {
        list: async ({ head }: { head?: string }) => ({
          data: head ? pulls.filter((pull) => head.endsWith(`:${pull.head.ref}`)) : pulls,
        }),
        create: calls.createPull,
      },
      git: {
        getRef: async ({ ref }: { ref: string }) => {
          if (ref === 'heads/main') return { data: { object: { sha: 'main-sha' } } };
          if (options.branchExists) return { data: { object: { sha: 'old' } } };
          throw Object.assign(new Error('Not Found'), { status: 404 });
        },
        getCommit: async () => ({ data: { tree: { sha: 'base-tree' } } }),
        createTree: calls.createTree,
        createCommit: async () => ({ data: { sha: 'commit-sha' } }),
        createRef: calls.createRef,
      },
    },
  };
  return { octokit: octokit as unknown as Octokit, calls };
}

function params(overrides: Partial<RunMastersDraftParams> = {}): RunMastersDraftParams {
  return {
    unknown: UNKNOWN,
    context: CONTEXT,
    dryRun: false,
    config: { appId: '1', installationId: 2, privateKey: 'key' },
    generateSlug: async (text) => ({ 新しい作品: 'new-work', 港店: 'minato' })[text] ?? 'x',
    dictionaryNames: ['既存作品'],
    readLocalFiles: () => FILES,
    createClient: async () => fakeOctokit().octokit,
    log: () => {},
    ...overrides,
  };
}

describe('runMastersDraft', () => {
  it('一覧に無い物が無ければ何もしない', async () => {
    expect(await runMastersDraft(params({ unknown: { works: [], venues: [], unpairedSlugs: [] } }))).toEqual({ kind: 'none' });
  });

  it('dry-run と設定が無い時は PR を作らず、足す行をログに出す', async () => {
    const lines: string[] = [];
    const createClient = jest.fn(async () => fakeOctokit().octokit);
    const outcome = await runMastersDraft(params({ dryRun: true, createClient, log: (line) => lines.push(line) }));
    expect(outcome).toEqual({ kind: 'logged', reason: 'dry-run', names: ['新しい作品', 'テストカフェ 港店'] });
    expect(createClient).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('slug: test-cafe-minato');
    expect((await runMastersDraft(params({ config: null }))).kind).toBe('logged');
  });

  it('main の上に 1 つのコミットで書き、下書きのブランチから PR を作る', async () => {
    const fake = fakeOctokit();
    const outcome = await runMastersDraft(params({ createClient: async () => fake.octokit }));
    expect(outcome).toEqual({ kind: 'opened', url: 'https://github.com/owner/templates/pull/42', existing: false, names: ['新しい作品', 'テストカフェ 港店'] });
    const tree = fake.calls.createTree.mock.calls[0]![0].tree;
    expect(tree.map((item) => item.path).sort()).toEqual([DRAFT_FILE_PATHS.titles, DRAFT_FILE_PATHS.venues].sort());
    expect(fake.calls.createRef).toHaveBeenCalledWith(expect.objectContaining({ ref: 'refs/heads/masters-draft/collabo-cafe-01testpost', sha: 'commit-sha' }));
    expect(fake.calls.createPull.mock.calls[0]![0].title).toContain('collabo-cafe/01testpost');
  });

  it('同じブランチの PR が開いていれば、作らずにそれを返す', async () => {
    const fake = fakeOctokit({
      openPulls: [{ number: 7, html_url: 'https://github.com/owner/templates/pull/7', head: { ref: 'masters-draft/collabo-cafe-01testpost', sha: 'head-sha' } }],
      filesByRef: { 'head-sha': FILES },
    });
    const outcome = await runMastersDraft(params({ createClient: async () => fake.octokit }));
    expect(outcome).toMatchObject({ kind: 'opened', url: 'https://github.com/owner/templates/pull/7', existing: true });
    expect(fake.calls.createRef).not.toHaveBeenCalled();
  });

  it('開いている別の下書きの PR に全部あれば作らない', async () => {
    const other: DraftFiles = {
      ...FILES,
      titles: `${FILES.titles}  "新しい作品":\n    slug: new-work\n`,
      venues: `${FILES.venues}  "テストカフェ 港店":\n    slug: test-cafe-minato\n`,
    };
    const fake = fakeOctokit({
      openPulls: [{ number: 8, html_url: 'u', head: { ref: 'masters-draft/collabo-cafe-other', sha: 'other-sha' } }],
      filesByRef: { 'other-sha': other },
    });
    expect((await runMastersDraft(params({ createClient: async () => fake.octokit }))).kind).toBe('already');
  });

  it('ブランチだけが残っている (PR は閉じられた) 時は作り直さない', async () => {
    const fake = fakeOctokit({ branchExists: true });
    expect((await runMastersDraft(params({ createClient: async () => fake.octokit }))).kind).toBe('closed-before');
    expect(fake.calls.createRef).not.toHaveBeenCalled();
  });

  it('GitHub の失敗は例外にせず failed で返す', async () => {
    const error = new Error('boom');
    const fake = fakeOctokit({ createRefError: error });
    expect(await runMastersDraft(params({ createClient: async () => fake.octokit }))).toEqual({
      kind: 'failed',
      error,
      names: ['新しい作品', 'テストカフェ 港店'],
    });
  });
});

describe('describeMastersDraftForArticlePr', () => {
  it('名前とリンクだけを書き、slug は書かない', () => {
    const text = describeMastersDraftForArticlePr({ kind: 'opened', url: 'https://example.com/pr/1', existing: false, names: ['新しい作品'] });
    expect(text).toContain('- 新しい作品');
    expect(text).toContain('https://example.com/pr/1');
    expect(text).not.toContain('new-work');
  });

  it('何も無ければ空、失敗は知らせる', () => {
    expect(describeMastersDraftForArticlePr({ kind: 'none' })).toBe('');
    expect(describeMastersDraftForArticlePr({ kind: 'failed', error: new Error('x'), names: ['a'] })).toContain('作れませんでした');
  });
});
