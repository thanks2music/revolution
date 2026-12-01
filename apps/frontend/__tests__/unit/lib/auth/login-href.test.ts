import { loginHref } from '@/lib/auth/login-href';
import { sanitizeNextPath } from '@/lib/auth/safe-redirect';

describe('ヘッダーの「ログイン」の行き先', () => {
  it('今のページを next に入れ、ログインの後に戻れるようにする', () => {
    expect(loginHref('/titles/jujutsu-kaisen')).toBe('/login?next=%2Ftitles%2Fjujutsu-kaisen');
    expect(loginHref('/collabo-cafe/11/2026-osaka')).toBe(
      '/login?next=%2Fcollabo-cafe%2F11%2F2026-osaka'
    );
  });

  it('付けた next は、受け取る側の sanitizeNextPath を通っても同じパスに戻る', () => {
    const href = loginHref('/articles/01JABCDEF');
    const next = new URL(href, 'http://localhost').searchParams.get('next');
    expect(sanitizeNextPath(next)).toBe('/articles/01JABCDEF');
  });

  it('トップ・ログイン・オンボーディング・パスが無い時は next を付けない', () => {
    expect(loginHref('/')).toBe('/login');
    expect(loginHref('/login')).toBe('/login');
    expect(loginHref('/onboarding')).toBe('/login');
    expect(loginHref(null)).toBe('/login');
    expect(loginHref(undefined)).toBe('/login');
    expect(loginHref('')).toBe('/login');
  });

  it('クエリも戻り先に入れ、sanitizeNextPath を通っても検索の語が残る', () => {
    const href = loginHref('/search', 'q=%E5%91%AA%E8%A1%93&type=cafe');
    expect(href).toBe('/login?next=%2Fsearch%3Fq%3D%25E5%2591%25AA%25E8%25A1%2593%26type%3Dcafe');
    const next = new URL(href, 'http://localhost').searchParams.get('next');
    expect(sanitizeNextPath(next)).toBe('/search?q=%E5%91%AA%E8%A1%93&type=cafe');
    expect(loginHref('/search', '?q=a')).toBe('/login?next=%2Fsearch%3Fq%3Da');
  });

  it('ログインの画面では持っている next を残し、オンボーディングでは next を付けない。トップはクエリがある時だけ付ける', () => {
    expect(loginHref('/login', 'next=%2Freview')).toBe('/login?next=%2Freview');
    expect(loginHref('/onboarding', 'x=1')).toBe('/login');
    expect(loginHref('/', '')).toBe('/login');
    expect(loginHref('/', 'q=a')).toBe('/login?next=%2F%3Fq%3Da');
  });

  it('受け取る側で弾かれるクエリ (// や \\、制御文字、壊れた % を含む) は外し、パスだけを戻り先にする', () => {
    for (const q of [
      'q=https://example.com',
      'q=https%3A%2F%2Fexample.com',
      'q=a%5Cb',
      'q=%E0%A4%A',
      'q=%0A',
    ]) {
      const href = loginHref('/search', q);
      expect(href).toBe('/login?next=%2Fsearch');
      const next = new URL(href, 'http://localhost').searchParams.get('next');
      expect(sanitizeNextPath(next)).toBe('/search');
    }
    expect(loginHref('/', 'q=https://x')).toBe('/login');
  });

  it('ログインの画面で持っている next は、検めずにそのまま渡す (受け取る側の sanitizeNextPath が倒す)', () => {
    const href = loginHref('/login', 'next=%2F%2Fevil.com');
    expect(href).toBe('/login?next=%2F%2Fevil.com');
    const next = new URL(href, 'http://localhost').searchParams.get('next');
    expect(sanitizeNextPath(next)).toBe('/mypage');
  });

  it('/login と前方一致するだけの別のパスには next を付ける', () => {
    expect(loginHref('/login-help')).toBe('/login?next=%2Flogin-help');
  });
});
