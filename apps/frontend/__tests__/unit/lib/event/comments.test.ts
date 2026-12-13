import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as Sentry from '@sentry/nextjs';

/**
 * `lib/event/comments.ts` の、企画のページに描く読み取り (Layer 2)。
 *
 * - 資格情報の無いビルドでは問い合わせずに 0 件
 * - 読めた時は最初のページと見出しの件数を返し、書いた人の画像は配信側の URL にする
 * - 画像の基点が無い・画像が無い時は、画像を null にする (頭文字で出す)
 * - 読めなかった時は null を返し、Sentry に残す (ページの残りは出す)
 *
 * 関数の中身 (伏せ字・並べ方) は実 DB の結合テスト (`__tests__/integration/event-comments.test.ts`) が見る
 */

const mockHasCredentials = jest.fn<() => boolean>();
const mockRpc =
  jest.fn<(name: string, args: unknown) => Promise<{ data: unknown; error: unknown }>>();
const mockEnv: { REVIEW_PUBLIC_MEDIA_BASE_URL?: string } = {};

jest.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({ rpc: mockRpc }),
  hasPublicSupabaseCredentials: () => mockHasCredentials(),
}));
jest.mock('@/lib/env', () => ({
  get env() {
    return mockEnv;
  },
}));

/** mock を当ててから読む (静的な import だと mock より先に評価される) */
const load = () => import('@/lib/event/comments');

const row = {
  id: 1,
  state: 'visible',
  body: 'たのしみ',
  created_at: '2026-12-08T03:00:00Z',
  edited: false,
  like_count: 2,
  reply_count: 0,
  author_name: 'みかん',
  author_username: 'mikan',
  author_avatar_key: 'avatars/abc',
  author_public_profile: true,
  total_count: 1,
};

function answer(byName: Record<string, unknown>) {
  mockRpc.mockImplementation(async name =>
    name in byName ? { data: byName[name], error: null } : { data: null, error: new Error(name) }
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockHasCredentials.mockReturnValue(true);
  mockEnv.REVIEW_PUBLIC_MEDIA_BASE_URL = 'https://img.example.test';
});

describe('fetchEventCommentsForPage', () => {
  it('returns no comments without asking when the build has no credentials', async () => {
    mockHasCredentials.mockReturnValue(false);
    await expect((await load()).fetchEventCommentsForPage(7)).resolves.toEqual({
      page: { comments: [], total: 0 },
      count: 0,
    });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns the first page (new first) and the header count', async () => {
    answer({ list_event_comments: [row], count_event_comments: 3 });
    const result = await (await load()).fetchEventCommentsForPage(7);

    expect(result?.count).toBe(3);
    expect(result?.page.total).toBe(1);
    expect(result?.page.comments[0]).toMatchObject({ id: 1, body: 'たのしみ', likeCount: 2 });
    expect(result?.page.comments[0].author?.avatar?.src).toMatch(/^https:\/\/img\.example\.test\//);
    expect(mockRpc).toHaveBeenCalledWith(
      'list_event_comments',
      expect.objectContaining({ p_event_id: 7, p_sort: 'new', p_offset: 0 })
    );
  });

  it('returns null and reports to Sentry when the read fails', async () => {
    answer({ list_event_comments: [row] }); // the count fails
    await expect((await load()).fetchEventCommentsForPage(7)).resolves.toBeNull();
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { page: 'event', part: 'comments' },
    });
  });
});

describe('toAuthor', () => {
  const author = {
    author_name: 'みかん',
    author_username: 'mikan',
    author_avatar_key: 'avatars/abc',
    author_public_profile: true,
  };

  it('builds the delivery URLs of the avatar', async () => {
    const { toAuthor } = await load();
    const view = toAuthor(author).avatar;
    expect(view?.src).toMatch(/^https:\/\/img\.example\.test\/avatars\/abc/);
    expect(view?.avifSrcSet).toContain('avif');
  });

  it('has no avatar when the member has none or the media base URL is not set', async () => {
    const { toAuthor } = await load();
    expect(toAuthor({ ...author, author_avatar_key: null }).avatar).toBeNull();
    mockEnv.REVIEW_PUBLIC_MEDIA_BASE_URL = undefined;
    expect(toAuthor(author).avatar).toBeNull();
  });

  it('keeps a withdrawn member as a null name', async () => {
    const { toAuthor } = await load();
    expect(toAuthor({ ...author, author_name: null, author_username: null }).name).toBeNull();
  });
});
