/**
 * Layer 2: 記事 PR に preview のラベルを付ける (GitHub API は差し替える)
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

// @octokit/rest は ESM のため import 評価を止める
jest.mock('@/lib/github/client', () => ({
  REPO_CONFIG: { owner: 'owner', repo: 'repo', baseBranch: 'main', contentBasePath: 'content' },
}));

const { addPreviewLabel, PREVIEW_LABEL } = require('@/lib/github/preview-label') as typeof import('@/lib/github/preview-label');
const Sentry = require('@sentry/nextjs') as { captureMessage: jest.Mock };

function fakeClient(addLabels: jest.Mock<() => Promise<unknown>>) {
  return { issues: { addLabels } };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('addPreviewLabel', () => {
  it('PR に preview のラベルを付け、true を返す', async () => {
    const addLabels = jest.fn<() => Promise<unknown>>().mockResolvedValue({ data: [] });

    await expect(addPreviewLabel(fakeClient(addLabels), 515)).resolves.toBe(true);

    expect(PREVIEW_LABEL).toBe('preview');
    expect(addLabels).toHaveBeenCalledWith({ owner: 'owner', repo: 'repo', issue_number: 515, labels: ['preview'] });
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('付けられなかった時は投げずに false を返し、Sentry に warning を送る', async () => {
    const addLabels = jest.fn<() => Promise<unknown>>().mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));

    await expect(addPreviewLabel(fakeClient(addLabels), 515)).resolves.toBe(false);

    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Preview label not added',
      expect.objectContaining({ level: 'warning', fingerprint: ['preview-label-not-added', '403'] }),
    );
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('PR #515'));
  });
});
