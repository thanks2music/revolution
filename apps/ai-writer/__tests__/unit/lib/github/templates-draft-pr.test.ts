/**
 * templates-draft-pr (Layer 2): templates に下書きの PR を作る GitHub の境界。偽の Octokit で契約を確かめる
 *
 * YAML は架空の fixture。
 */
import { describe, expect, it } from '@jest/globals';

import { createDraftPr, listOpenDraftFiles, readDraftFiles, type CreateDraftPrParams } from '@/lib/github/templates-draft-pr';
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
    expect(await createDraftPr(octokit, PARAMS)).toEqual({ kind: 'opened', number: 42, url: 'https://github.com/owner/templates/pull/42', existing: false });
    expect(calls.createRef).toHaveBeenCalledTimes(1);
    expect(calls.createPull).toHaveBeenCalledWith(expect.objectContaining({ head: BRANCH, base: 'main' }));
  });

  it('この記事のブランチの PR が開いていれば、それを返す', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({
      files: FILES,
      branches: [BRANCH],
      openPulls: [{ number: 7, html_url: 'https://github.com/owner/templates/pull/7', head: { ref: BRANCH, sha: 's' } }],
    });
    expect(await createDraftPr(octokit, PARAMS)).toEqual({ kind: 'opened', number: 7, url: 'https://github.com/owner/templates/pull/7', existing: true });
    expect(calls.createPull).not.toHaveBeenCalled();
  });

  it('この記事のブランチの PR が閉じられていれば、作り直さない', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({
      files: FILES,
      branches: [BRANCH],
      closedPulls: [{ number: 9, html_url: 'u', head: { ref: BRANCH, sha: 's' } }],
    });
    expect(await createDraftPr(octokit, PARAMS)).toEqual({ kind: 'closed-before', branch: BRANCH });
    expect(calls.createPull).not.toHaveBeenCalled();
  });

  it('ブランチだけが残っていて PR が 1 本も無ければ (前の実行が PR の前に失敗)、そのブランチから PR だけを作る', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({ files: FILES, branches: [BRANCH] });
    expect(await createDraftPr(octokit, PARAMS)).toMatchObject({ kind: 'opened', existing: false });
    expect(calls.createRef).not.toHaveBeenCalled();
    expect(calls.createPull).toHaveBeenCalledTimes(1);
  });

  it('送り直しで createRef が 422 になっても、ブランチができていれば PR を作る', async () => {
    const { octokit, calls } = fakeTemplatesOctokit({
      files: FILES,
      createRefError: Object.assign(new Error('Reference already exists'), { status: 422 }),
      createRefCreates: true,
    });
    expect(await createDraftPr(octokit, PARAMS)).toMatchObject({ kind: 'opened' });
    expect(calls.createPull).toHaveBeenCalledTimes(1);
  });

  it('ほかの失敗はそのまま投げる', async () => {
    const error = Object.assign(new Error('boom'), { status: 500 });
    const { octokit } = fakeTemplatesOctokit({ files: FILES, createRefError: error });
    await expect(createDraftPr(octokit, PARAMS)).rejects.toBe(error);
  });
});
