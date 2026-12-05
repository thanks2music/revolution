/**
 * templates-draft-pr (Layer 2): templates に下書きの PR を作る GitHub の境界。偽の Octokit で契約を確かめる
 *
 * YAML は架空の fixture。
 */
import { describe, expect, it } from '@jest/globals';

import {
  appendToDraftPr,
  createDraftPr,
  listOpenDraftFiles,
  readDraftFiles,
  resolveDraftBranch,
  type CreateDraftPrParams,
} from '@/lib/github/templates-draft-pr';
import { DRAFT_FILE_PATHS, type DraftFiles } from '@/lib/masters-draft/build-masters-draft';

import { fakeTemplatesOctokit } from '../../../helpers/fake-templates-octokit';

const FILES: DraftFiles = {
  titles: 'titles: {}\n',
  generatedTitles: 'titles:\n  "生成の作品": generated-work\n',
  venues: 'venues: {}\n',
  brands: 'brand_slugs: {}\n',
};

const BRANCH = 'masters-draft/collabo-cafe-01testpost';

const PARAMS: CreateDraftPrParams = {
  branch: BRANCH,
  title: 'title',
  body: 'body',
  commitMessage: 'message',
  files: { [DRAFT_FILE_PATHS.venues]: 'venues: {}\n' },
  baseSha: 'main-sha',
};

describe('readDraftFiles / listOpenDraftFiles', () => {
  it('main からは自動生成の辞書も読み、開いている別の下書きの PR からは足し先の 3 つだけを読む (この記事のブランチは除く)', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({
      files: FILES,
      openPulls: [
        { number: 1, html_url: 'u', head: { ref: 'masters-draft/other', sha: 'other-sha' } },
        { number: 2, html_url: 'u', head: { ref: BRANCH, sha: 'own-sha' } },
        { number: 3, html_url: 'u', head: { ref: 'feature/not-a-draft', sha: 'x-sha' } },
      ],
    });
    expect(await readDraftFiles(octokit, 'main-sha')).toEqual(FILES);
    const drafts = await listOpenDraftFiles(octokit, BRANCH);
    expect(drafts).toEqual([{ ...FILES, generatedTitles: '' }]);
    const refs = calls.getContent.mock.calls.map(([args]) => `${args.ref}:${args.path}`);
    expect(refs.filter((ref) => ref.startsWith('other-sha:'))).toHaveLength(3);
    expect(refs.some((ref) => ref.startsWith('own-sha:') || ref.startsWith('x-sha:'))).toBe(false);
  });

  it('1MB を超えて中身が返らないファイルは、空として扱わずに例外にする', async () => {
    const { octokit } = fakeTemplatesOctokit({ files: FILES, tooLargePaths: [DRAFT_FILE_PATHS.generatedTitles] });
    await expect(readDraftFiles(octokit, 'main-sha')).rejects.toThrow('encoding: none');
  });
});

describe('createDraftPr', () => {
  it('ブランチが無ければ、コミットとブランチと PR を作る', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({ files: FILES });
    expect(await createDraftPr(octokit, PARAMS)).toEqual({ number: 42, url: 'https://github.com/owner/templates/pull/42' });
    expect(calls.createRef).toHaveBeenCalledTimes(1);
    expect(calls.createPull).toHaveBeenCalledWith(expect.objectContaining({ head: BRANCH, base: 'main' }));
  });

  it('ブランチだけが残っていて PR が無ければ (前の実行が PR の前に失敗)、今回の中身をその先頭にコミットしてから PR を作る', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({ files: FILES, branches: [BRANCH] });
    expect(await createDraftPr(octokit, PARAMS)).toMatchObject({ number: 42 });
    expect(calls.createRef).not.toHaveBeenCalled();
    expect(calls.createTree.mock.calls[0]![0].tree.map((item) => item.path)).toEqual([DRAFT_FILE_PATHS.venues]);
    expect(calls.updateRef).toHaveBeenCalledWith(expect.objectContaining({ ref: `heads/${BRANCH}`, sha: 'commit-sha', force: false }));
    expect(calls.createPull).toHaveBeenCalledTimes(1);
  });

  it('送り直しで createRef が 422 になっても、ブランチができていれば PR を作る', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({
      files: FILES,
      createRefError: Object.assign(new Error('Reference already exists'), { status: 422 }),
      createRefCreates: true,
    });
    expect(await createDraftPr(octokit, PARAMS)).toMatchObject({ number: 42 });
    expect(calls.createPull).toHaveBeenCalledTimes(1);
  });

  it('送り直しで pulls.create が 422 になっても、PR ができていればそれを返す', async () => {
    const { octokit } = fakeTemplatesOctokit({
      files: FILES,
      createPullError: Object.assign(new Error('A pull request already exists'), { status: 422 }),
      createPullCreates: true,
    });
    expect(await createDraftPr(octokit, PARAMS)).toEqual({ number: 42, url: 'https://github.com/owner/templates/pull/42' });
  });

  it('ほかの失敗はそのまま投げる', async () => {
    const error = Object.assign(new Error('boom'), { status: 500 });
    const { octokit } = fakeTemplatesOctokit({ files: FILES, createRefError: error });
    await expect(createDraftPr(octokit, PARAMS)).rejects.toBe(error);
  });
});

describe('appendToDraftPr', () => {
  it('開いている PR の head の上にコミットを足し、ブランチを早送りし、本文に追記する', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({ files: FILES, branches: [BRANCH] });
    await appendToDraftPr(octokit, { number: 7, url: 'u', headSha: 'head-sha', body: '最初の本文' }, {
      branch: BRANCH,
      files: PARAMS.files,
      commitMessage: 'm',
      bodyAppendix: '## 追記',
    });
    expect(calls.updateRef).toHaveBeenCalledWith(expect.objectContaining({ ref: `heads/${BRANCH}`, sha: 'commit-sha', force: false }));
    expect(calls.updatePull).toHaveBeenCalledWith(expect.objectContaining({ pull_number: 7, body: '最初の本文\n\n## 追記' }));
  });
});

describe('resolveDraftBranch', () => {
  const pull = (ref: string, merged: boolean) => ({ number: 1, html_url: 'u', head: { ref, sha: 's' }, merged_at: merged ? '2026-12-06T00:00:00Z' : null });

  it('PR が何も無ければ、そのブランチを使う', async () => {
    const { octokit } = fakeTemplatesOctokit({ files: FILES });
    expect(await resolveDraftBranch(octokit, BRANCH)).toEqual({ kind: 'free', branch: BRANCH });
  });

  it('開いている PR があれば、そのブランチと PR を返す', async () => {
    const { octokit } = fakeTemplatesOctokit({ files: FILES, openPulls: [pull(BRANCH, false)] });
    expect(await resolveDraftBranch(octokit, BRANCH)).toMatchObject({ kind: 'open', branch: BRANCH, pr: { number: 1 } });
  });

  it('人が閉じた PR があれば、ブランチが消されていても作り直さない', async () => {
    const { octokit } = fakeTemplatesOctokit({ files: FILES, closedPulls: [pull(BRANCH, false)] });
    expect(await resolveDraftBranch(octokit, BRANCH)).toEqual({ kind: 'closed-before', branch: BRANCH });
  });

  it('マージ済みの PR しか無ければ、番号を付けた次のブランチを見る', async () => {
    const { octokit } = fakeTemplatesOctokit({ files: FILES, closedPulls: [pull(BRANCH, true)] });
    expect(await resolveDraftBranch(octokit, BRANCH)).toEqual({ kind: 'free', branch: `${BRANCH}-2` });
  });
});

describe('appendToDraftPr (本文の追記の失敗)', () => {
  it('本文に追記できなくても、コミットは足せているので例外にしない', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({ files: FILES, branches: [BRANCH], updatePullError: new Error('boom') });
    await expect(
      appendToDraftPr(octokit, { number: 7, url: 'u', headSha: 'head-sha', body: '' }, {
        branch: BRANCH,
        files: PARAMS.files,
        commitMessage: 'm',
        bodyAppendix: 'x',
      }),
    ).resolves.toBeUndefined();
    expect(calls.updateRef).toHaveBeenCalled();
  });
});
