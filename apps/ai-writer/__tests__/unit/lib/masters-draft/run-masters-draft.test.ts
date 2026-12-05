/**
 * runMastersDraft (Layer 2): 下書きを作り、templates に PR を出す。GitHub は偽の Octokit に差し替える
 *
 * YAML は架空の作品・会場の fixture。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { DRAFT_FILE_PATHS, type DraftFiles } from '@/lib/masters-draft/build-masters-draft';
import type { UnknownMasters } from '@/lib/masters-draft/find-unknown-masters';
import {
  describeMastersDraftForArticlePr,
  runMastersDraft,
  type RunMastersDraftParams,
} from '@/lib/masters-draft/run-masters-draft';

import { fakeTemplatesOctokit, type FakeTemplatesOptions } from '../../../helpers/fake-templates-octokit';

const FILES: DraftFiles = {
  titles: 'titles:\n  "既存作品":\n    slug: existing-work\n',
  generatedTitles: 'titles: {}\n',
  venues: 'venues:\n  "テストカフェ 駅前店":\n    slug: test-cafe-ekimae\n    prefecture: 東京都\n',
  brands: 'brand_slugs:\n  "テストカフェ": test-cafe\n',
};

/** 前の実行でこの記事の下書きに足した後のファイル */
const DRAFTED: DraftFiles = {
  ...FILES,
  titles: `${FILES.titles}  "新しい作品":\n    slug: "new-work"\n`,
  venues: `${FILES.venues}  "テストカフェ 港店":\n    slug: "test-cafe-minato"\n    prefecture: "東京都"\n`,
};

const UNKNOWN: UnknownMasters = {
  works: [{ name: '新しい作品', articleSlug: 'llm-new-work' }],
  venues: [
    { label: 'テストカフェ 港店', name: 'テストカフェ 港店', brand: { kind: 'known', name: 'テストカフェ', slug: 'test-cafe' }, location: '港店', prefecture: '東京都' },
  ],
  unpairedSlugs: [],
};

const CONTEXT = { eventType: 'collabo-cafe', postId: '01testpost', articleTitle: '架空作品 × テストカフェ', date: '2026-12-06' };
const OWN_BRANCH = 'masters-draft/collabo-cafe-01testpost';
const NAMES = ['新しい作品', 'テストカフェ 港店'];

function params(fake: Partial<FakeTemplatesOptions> = {}, overrides: Partial<RunMastersDraftParams> = {}) {
  const github = fakeTemplatesOctokit({ files: FILES, ...fake });
  const run: RunMastersDraftParams = {
    unknown: UNKNOWN,
    context: CONTEXT,
    dryRun: false,
    config: { appId: '1', installationId: 2, privateKey: 'key' },
    generateSlug: async (text) => ({ 新しい作品: 'new-work', 港店: 'minato' })[text] ?? 'x',
    dictionaryNames: ['既存作品'],
    readLocalFiles: () => FILES,
    createClient: async () => github.octokit,
    log: () => {},
    ...overrides,
  };
  return { run, calls: github.calls };
}

describe('runMastersDraft', () => {
  it('一覧に無い物が無ければ何もしない', async () => {
    expect(await runMastersDraft(params({}, { unknown: { works: [], venues: [], unpairedSlugs: [] } }).run)).toEqual({ kind: 'none' });
  });

  it('dry-run と設定が無い時は PR を作らず、足す行をログに出す', async () => {
    const lines: string[] = [];
    const createClient = jest.fn<RunMastersDraftParams['createClient']>();
    const outcome = await runMastersDraft(params({}, { dryRun: true, createClient, log: (line) => lines.push(line) }).run);
    expect(outcome).toEqual({ kind: 'logged', reason: 'dry-run', names: NAMES, unresolved: [] });
    expect(createClient).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('slug: "test-cafe-minato"');
    expect((await runMastersDraft(params({}, { config: null }).run)).kind).toBe('logged');
  });

  it('main の上に 1 つのコミットで書き、この記事のブランチから PR を作る', async () => {
    const { run, calls } = params();
    const outcome = await runMastersDraft(run);
    expect(outcome).toEqual({ kind: 'opened', url: 'https://github.com/owner/templates/pull/42', existing: false, names: NAMES, unresolved: [] });
    const tree = calls.createTree.mock.calls[0]![0].tree;
    expect(tree.map((item) => item.path).sort()).toEqual([DRAFT_FILE_PATHS.titles, DRAFT_FILE_PATHS.venues].sort());
    expect(calls.createRef).toHaveBeenCalledWith(expect.objectContaining({ ref: `refs/heads/${OWN_BRANCH}`, sha: 'commit-sha' }));
    expect(calls.createPull.mock.calls[0]![0].title).toContain('collabo-cafe/01testpost');
  });

  it('この記事の PR が開いていて、中身に今回の物が全部あれば、何も足さずにそれを返す', async () => {
    const { run, calls } = params({
      openPulls: [{ number: 7, html_url: 'https://github.com/owner/templates/pull/7', head: { ref: OWN_BRANCH, sha: 'own-sha' } }],
      filesByRef: { 'own-sha': DRAFTED },
      branches: [OWN_BRANCH],
    });
    expect(await runMastersDraft(run)).toEqual({
      kind: 'opened',
      url: 'https://github.com/owner/templates/pull/7',
      existing: true,
      names: NAMES,
      unresolved: [],
    });
    expect(calls.createRef).not.toHaveBeenCalled();
    expect(calls.updateRef).not.toHaveBeenCalled();
  });

  it('この記事の PR が開いていて、今回新しく見つけた物があれば、その PR に足す', async () => {
    const partly: DraftFiles = { ...FILES, titles: DRAFTED.titles };
    const { run, calls } = params({
      openPulls: [{ number: 7, html_url: 'https://github.com/owner/templates/pull/7', head: { ref: OWN_BRANCH, sha: 'own-sha' } }],
      filesByRef: { 'own-sha': partly },
      branches: [OWN_BRANCH],
    });
    expect(await runMastersDraft(run)).toMatchObject({ kind: 'opened', existing: true });
    const tree = calls.createTree.mock.calls[0]![0].tree;
    expect(tree.map((item) => item.path)).toEqual([DRAFT_FILE_PATHS.venues]);
    expect(tree[0]!.content).toContain('"テストカフェ 港店"');
    expect(calls.updateRef).toHaveBeenCalledWith(expect.objectContaining({ ref: `heads/${OWN_BRANCH}`, force: false }));
    expect(calls.updatePull.mock.calls[0]![0].body).toContain('## 追記 (2026-12-06)');
    expect(calls.createPull).not.toHaveBeenCalled();
  });

  it('開いている別の記事の下書きの PR に全部あれば作らない', async () => {
    const { run, calls } = params({
      openPulls: [{ number: 8, html_url: 'u', head: { ref: 'masters-draft/collabo-cafe-other', sha: 'other-sha' } }],
      filesByRef: { 'other-sha': DRAFTED },
    });
    expect((await runMastersDraft(run)).kind).toBe('already');
    expect(calls.createRef).not.toHaveBeenCalled();
  });

  it('この記事の PR が前に閉じられていれば作り直さない', async () => {
    const { run, calls } = params({
      closedPulls: [{ number: 9, html_url: 'u', head: { ref: OWN_BRANCH, sha: 'old' } }],
    });
    expect((await runMastersDraft(run)).kind).toBe('closed-before');
    expect(calls.createPull).not.toHaveBeenCalled();
  });

  it('この記事の下書きがマージされた後に新しい物が見つかれば、番号を付けたブランチで作る', async () => {
    const { run, calls } = params({
      closedPulls: [{ number: 9, html_url: 'u', head: { ref: OWN_BRANCH, sha: 'old' }, merged_at: '2026-12-06T00:00:00Z' }],
    });
    expect((await runMastersDraft(run)).kind).toBe('opened');
    expect(calls.createRef).toHaveBeenCalledWith(expect.objectContaining({ ref: `refs/heads/${OWN_BRANCH}-2` }));
  });

  it('slug を作れなかった物は unresolved に入れ、1 つも作れなければ失敗にする', async () => {
    const some = await runMastersDraft(
      params({}, { generateSlug: async (text) => (text === '港店' ? 'minato' : Promise.reject(new Error('UNKNOWN'))) }).run,
    );
    expect(some).toMatchObject({ kind: 'opened', unresolved: ['新しい作品'] });

    const none = await runMastersDraft(params({}, { generateSlug: async () => Promise.reject(new Error('UNKNOWN')) }).run);
    expect(none).toMatchObject({ kind: 'failed', names: NAMES });
  });

  it('開いている別の下書きのファイルを読めなくても (1MB 超)、例外にせず failed で返す', async () => {
    const { run } = params({
      openPulls: [{ number: 8, html_url: 'u', head: { ref: 'masters-draft/collabo-cafe-other', sha: 'other-sha' } }],
      tooLargePaths: [DRAFT_FILE_PATHS.titles],
    });
    expect(await runMastersDraft(run)).toMatchObject({ kind: 'failed', names: NAMES });
  });

  it('GitHub の失敗は例外にせず failed で返す', async () => {
    const error = Object.assign(new Error('boom'), { status: 500 });
    expect(await runMastersDraft(params({ createRefError: error }).run)).toEqual({ kind: 'failed', error, names: NAMES });
  });
});

describe('describeMastersDraftForArticlePr', () => {
  it('名前とリンクだけを書き、slug は書かない', () => {
    const text = describeMastersDraftForArticlePr({
      kind: 'opened',
      url: 'https://example.com/pr/1',
      existing: false,
      names: ['新しい作品'],
      unresolved: [],
    });
    expect(text).toContain('- 新しい作品');
    expect(text).toContain('https://example.com/pr/1');
    expect(text).not.toContain('new-work');
  });

  it('下書きに入れられなかった物を知らせる。設定が無い時に設定の名前は出さない', () => {
    const text = describeMastersDraftForArticlePr({ kind: 'logged', reason: 'no-config', names: ['a', 'b'], unresolved: ['b'] });
    expect(text).toContain('下書きに入れられなかった物: b');
    expect(text).not.toContain('GitHub App');
  });

  it('何も無ければ空、名前のある失敗は知らせ、名前の無い失敗は節を出さない', () => {
    expect(describeMastersDraftForArticlePr({ kind: 'none' })).toBe('');
    expect(describeMastersDraftForArticlePr({ kind: 'failed', error: new Error('x'), names: [] })).toBe('');
    expect(describeMastersDraftForArticlePr({ kind: 'failed', error: new Error('x'), names: ['a'] })).toContain('作れませんでした');
  });
});
