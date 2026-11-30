'use client';

import { Suspense, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';

import { loginHref } from '@/lib/auth/login-href';

type Props = { className?: string; children: ReactNode };

/**
 * ヘッダーの「ログイン」(SP の南京錠・PC の角丸のボタン)。`/login?next=<今のパスとクエリ>` へ送る。
 *
 * クエリ (検索の語など) も戻り先に入れる。useSearchParams は静的に描いたページで Suspense が要るので、
 * 読めるまではパスだけの行き先にしておく (見た目は同じ)。
 */
export function LoginLink(props: Props) {
  return (
    <Suspense fallback={<LoginLinkFor {...props} />}>
      <LoginLinkWithQuery {...props} />
    </Suspense>
  );
}

function LoginLinkWithQuery(props: Props) {
  return <LoginLinkFor {...props} search={useSearchParams().toString()} />;
}

function LoginLinkFor({ className, children, search }: Props & { search?: string }) {
  const pathname = usePathname();
  return (
    <Link href={loginHref(pathname, search)} className={className}>
      {children}
    </Link>
  );
}
