/** 名前を出せない投稿者 (退会した会員・見えない会員) の表示 */
export const WITHDRAWN_AUTHOR_NAME = '退会済みユーザー';

/**
 * 口コミの投稿者の表示名。退会した会員・見えない会員は null (画面では WITHDRAWN_AUTHOR_NAME を出す)。
 * 開催のページの口コミと、ページの外に出す口コミ (one-more-time #173) で同じ決まりを使う
 */
export function toAuthorName(
  profile: {
    display_name: string | null;
    username: string | null;
    withdrawn_at: string | null;
  } | null
): string | null {
  return profile && !profile.withdrawn_at
    ? (profile.display_name ?? profile.username ?? null)
    : null;
}
