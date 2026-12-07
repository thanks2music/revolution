import Link from 'next/link';

import { SITE_PAGES, type SitePageKey } from '@/lib/site-pages';

/**
 * サイトの案内のページ (`lib/site-pages.ts`) へのリンク。ページがあればリンク、まだ無ければ (押せる色にもせず)
 * 名前だけを出す。サイトについて (`/about`) と、規約の本文 (`content/legal/*.mdx`) が使う
 */
export function SitePageLink({ page, label }: { page: SitePageKey; label?: string }) {
  const { name, href } = SITE_PAGES[page] as { name: string; href?: string };
  const text = label ?? name;
  return href ? (
    <Link href={href} className="font-bold text-primary-700 hover:underline">
      {text}
    </Link>
  ) : (
    <span className="font-bold text-ink-strong">{text}</span>
  );
}
