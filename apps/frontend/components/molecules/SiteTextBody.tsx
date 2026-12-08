import type { MDXRemoteProps } from 'next-mdx-remote/rsc';

import { CustomMDX } from '@/components/mdx';
import { LegalTable } from '@/components/molecules/legal/LegalTable';
import { SitePageLink } from '@/components/molecules/SitePageLink';

/**
 * サイトの文面 (規約・アップデート情報) の本文。記事 (`components/mdx.tsx`) の見た目を、Figma v5 の文面のページに合わせて上書きする
 */
const siteTextComponents: MDXRemoteProps['components'] = {
  SitePageLink,
  // 記事の p (上下の余白・灰色の文字) を打ち消し、Body の行間と色をそのまま使う
  p: props => <p {...props} />,
  h2: props => (
    <h2 className="pt-1 font-display text-[0.9375rem] font-bold leading-normal" {...props} />
  ),
  ol: props => <ol className="list-decimal space-y-1 pl-5 marker:text-ink-body" {...props} />,
  ul: props => <ul className="list-['・'] space-y-1 pl-4 marker:text-ink-body" {...props} />,
  li: props => <li className="pl-0.5 [&>ol]:mt-1 [&>ul]:mt-1" {...props} />,
  strong: props => <strong className="font-bold" {...props} />,
  // サイトの中のページは SitePageLink で書く (まだ無いページを文字だけにするため)。ここに来るのは外のサイト
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-bold text-primary-700 hover:underline"
    >
      {children}
    </a>
  ),
  table: LegalTable,
};

export function SiteTextBody({ source }: { source: string }) {
  return (
    <div className="space-y-2.5 text-sm leading-[1.75] text-ink-strong">
      <CustomMDX source={source} components={siteTextComponents} />
    </div>
  );
}
