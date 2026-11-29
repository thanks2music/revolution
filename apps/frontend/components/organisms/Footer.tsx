import Link from 'next/link';

import { siteConfig } from '@/lib/metadata';
import { BRAND_FORMULA, FOOTER_LINE } from '@/lib/site-copy';
import { SITE_PAGES } from '@/lib/site-pages';

/** フッターに並べるページ。まだ無いページは名前だけ (`lib/site-pages.ts`) */
const pages: { name: string; href?: string }[] = Object.values(SITE_PAGES);

/**
 * 全ページのフッター (Figma v5)。ブランドの式 (黄色のマーカー) と一文、ページの名前、© を置く。
 * ログインの導線はヘッダーと下のタブにあるので、フッターには置かない
 */
const Footer = () => {
  return (
    <footer className="mt-16 border-t bg-bg-primary md:mt-24">
      <div className="w-main mx-auto flex flex-col gap-5 py-8 md:flex-row md:items-start md:justify-between md:gap-10 md:py-10">
        <div>
          <p className="font-display text-base font-black text-ink-strong md:text-lg">
            <span className="bg-[linear-gradient(transparent_60%,var(--color-accent-yellow)_60%)] px-0.5">
              {BRAND_FORMULA}
            </span>
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{FOOTER_LINE}</p>
        </div>

        <div className="flex flex-col gap-3 md:items-end">
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-body">
            {pages.map(page => (
              <li key={page.name}>
                {page.href ? (
                  <Link href={page.href} className="transition-colors hover:text-primary-600">
                    {page.name}
                  </Link>
                ) : (
                  <span>{page.name}</span>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-muted">© {siteConfig.name}</p>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
