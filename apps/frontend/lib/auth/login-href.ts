import { isSafeNextPath } from '@/lib/auth/safe-redirect';

/**
 * ヘッダーの「ログイン」の行き先 (Layer 1、純粋関数)。
 *
 * ログインの後に今のページへ戻れるよう、`/login?next=<今のパスとクエリ>` にする (検索の語なども残す)。`next` の安全確認は
 * 受け取る側 (`/login` の page と LoginForm、`/auth/callback`) が `sanitizeNextPath` で行うので、
 * ここでは付けるかどうかと、受け取る側で弾かれないか (isSafeNextPath) だけを決める。
 *
 * `next` を付けない所:
 * - `/login` そのもの (ログインの後にログインへ戻ってしまう。持っている ?next= はそのまま残す)
 * - `/onboarding` (ログインの後は middleware が状態に応じて送り先を決める)
 * - クエリの無いトップ (`/`) と、パスが取れない時 (既定の戻り先 = マイページで足りる)
 */
const NO_NEXT_PREFIXES = ['/login', '/onboarding'] as const;

export const LOGIN_PATH = '/login';

/**
 * @param pathname 今のパス (`usePathname()`)
 * @param search 今のクエリ (`useSearchParams().toString()`。先頭の `?` は無くても有っても良い)
 */
export function loginHref(pathname: string | null | undefined, search?: string | null): string {
  if (!pathname || !pathname.startsWith('/')) return LOGIN_PATH;
  const query = search ? (search.startsWith('?') ? search : `?${search}`) : '';
  // ログインの画面にいる時は、持っている戻り先 (?next=) をそのまま残す
  if (pathname === LOGIN_PATH) return `${LOGIN_PATH}${query}`;
  const excluded = NO_NEXT_PREFIXES.some(
    prefix => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (excluded) return LOGIN_PATH;
  // 受け取る側の sanitizeNextPath は、クエリも含めて弾くことがある (検索の語に URL を入れた時の `//` など)。
  // 弾かれるとマイページに倒れるので、その時はクエリを外してパスだけ戻す
  const withQuery = `${pathname}${query}`;
  const target = query && isSafeNextPath(withQuery) ? withQuery : pathname;
  if (target === '/') return LOGIN_PATH;
  return `${LOGIN_PATH}?next=${encodeURIComponent(target)}`;
}
