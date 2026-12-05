/**
 * Layer 2: 新しい記事の PR の GitHub 側 (PR を作った後に preview のラベルを付ける)
 *
 * Firestore と GitHub は差し替える。重複の確かめ方や Firestore の書き込みは、ここでは見ない
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

// @octokit/rest は ESM のため import 評価を止め、クライアントを差し替える
jest.mock('@/lib/github/client', () => ({
  createGitHubClient: jest.fn(),
  REPO_CONFIG: { owner: 'owner', repo: 'repo', baseBranch: 'main', contentBasePath: 'content' },
  SERVICE_ACCOUNT_COMMITTER: { name: 'Revolution AI Writer', email: 'ai-writer@revolution.example.com' },
  wrapNetworkError: (error: unknown) => {
    throw new Error(`wrapped: ${(error as Error).message}`);
  },
}));
jest.mock('@/lib/firestore', () => ({
  checkEventDuplication: jest.fn(async () => ({ isDuplicate: false })),
  updateEventStatus: jest.fn(async () => undefined),
}));
jest.mock('@/lib/firebase/admin', () => ({ getAdminDb: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({ collection: () => ({ doc: () => ({ set: async () => undefined }) }) }),
  Timestamp: { now: () => 'now' },
}));

const { createGitHubClient } = require('@/lib/github/client') as { createGitHubClient: jest.Mock };
const { updateEventStatus } = require('@/lib/firestore') as { updateEventStatus: jest.Mock };
const { createMdxPr } = require('@/lib/github/create-mdx-pr') as typeof import('@/lib/github/create-mdx-pr');

function fakeOctokit() {
  return {
    git: {
      getRef: jest.fn<() => Promise<unknown>>().mockResolvedValue({ data: { object: { sha: 'base-sha' } } }),
      createRef: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
    },
    repos: {
      createOrUpdateFileContents: jest
        .fn<() => Promise<unknown>>()
        .mockResolvedValue({ data: { commit: { sha: 'commit-sha' } } }),
    },
    issues: {
      addLabels: jest.fn<() => Promise<unknown>>().mockResolvedValue({ data: [] }),
    },
    pulls: {
      list: jest.fn<() => Promise<unknown>>().mockResolvedValue({ data: [] }),
      create: jest.fn<() => Promise<unknown>>().mockResolvedValue({ data: { number: 515, html_url: 'https://github.com/owner/repo/pull/515' } }),
    },
  };
}

const params = {
  mdxContent: '---\npost_id: "01m8nvv90y8gcxbq"\n---\n本文\n',
  filePath: 'apps/ai-writer/content/collabo-cafe/sample-work/01m8nvv90y8gcxbq.mdx',
  title: '✨ Generate MDX (AI Writer): collabo-cafe/01m8nvv90y8gcxbq',
  body: '本文',
  branchName: 'ai-writer/mdx-collabo-cafe-01m8nvv90y8gcxbq',
  context: {
    workTitle: '作品',
    storeName: '店',
    eventTypeName: 'コラボカフェ',
    year: 2026,
    postId: '01m8nvv90y8gcxbq',
    workSlug: 'sample-work',
    canonicalKey: 'sample-work:store:collabo-cafe:2026',
  },
};

let octokit: ReturnType<typeof fakeOctokit>;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  octokit = fakeOctokit();
  createGitHubClient.mockResolvedValue(octokit as never);
});

describe('createMdxPr', () => {
  it('PR を作った後に preview のラベルを付ける', async () => {
    const result = await createMdxPr(params);

    expect(octokit.pulls.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: params.title, head: params.branchName, base: 'main' }),
    );
    expect(octokit.issues.addLabels).toHaveBeenCalledWith({ owner: 'owner', repo: 'repo', issue_number: 515, labels: ['preview'] });
    expect(result).toEqual({
      prNumber: 515,
      prUrl: 'https://github.com/owner/repo/pull/515',
      branchName: params.branchName,
      commitSha: 'commit-sha',
    });
  });

  it('preview のラベルを付けられなくても、PR の作成は成功として返し、Firestore を generated にする', async () => {
    octokit.issues.addLabels.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));

    await expect(createMdxPr(params)).resolves.toMatchObject({ prNumber: 515 });
    expect(updateEventStatus).toHaveBeenCalledWith(params.context.canonicalKey, 'generated');
  });
});
