import type { ReactNode } from 'react';
import type { MDXRemoteProps } from 'next-mdx-remote/rsc';

import Layout from '@/components/templates/Layout';
import { CustomMDX } from '@/components/mdx';
import { LegalTable } from '@/components/molecules/legal/LegalTable';
import { SitePageLink } from '@/components/molecules/SitePageLink';
import { formatEnactedDate, type LegalDocument } from '@/lib/legal/document';

/**
 * 規約のページ (プライバシーポリシー・利用規約・投稿ガイドライン。Figma v5 A-1〜A-3、PC `161:956` ほか)。
 * スマホは目次を見出しの下に、PC は目次を左に置いて上に貼り付ける。本文は見出しごとのカードにする。
 */

/** 規約の本文の部品。記事 (`components/mdx.tsx`) の見た目を上書きする */
const legalComponents: MDXRemoteProps['components'] = {
  SitePageLink,
  // 記事の p (上下の余白・灰色の文字) を打ち消し、Body の行間と色をそのまま使う
  p: props => <p {...props} />,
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

function Body({ source }: { source: string }) {
  return (
    <div className="space-y-2.5 text-sm leading-[1.75] text-ink-strong">
      <CustomMDX source={source} components={legalComponents} />
    </div>
  );
}

function Card({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <section
      id={id}
      className="scroll-mt-6 rounded-2xl border border-(--line-soft) bg-bg-elevated p-4.5"
    >
      {children}
    </section>
  );
}

export default function LegalPage({ doc }: { doc: LegalDocument }) {
  return (
    <Layout hidePt>
      {/* スマホは 見出し → 目次 → 本文 の順。PC は目次を左の列に置き、見出しと本文を右の列に積む */}
      <div className="w-main mx-auto flex flex-col gap-5 py-6 md:grid md:grid-cols-[16rem_minmax(0,1fr)] md:grid-rows-[auto_1fr] md:items-start md:gap-x-10 md:gap-y-4 md:py-8">
        <h1 className="font-display text-[1.375rem] font-bold leading-[1.4] text-ink-strong md:col-start-2 md:row-start-1">
          {doc.title}
        </h1>

        <nav
          aria-label="目次"
          className="rounded-2xl border border-(--line-soft) bg-bg-elevated px-4 py-3.5 md:sticky md:top-6 md:max-h-[calc(100vh-3rem)] md:overflow-y-auto md:col-start-1 md:row-span-2 md:row-start-1"
        >
          <p className="text-xs font-bold leading-[1.75] text-ink-muted">目次</p>
          <ol className="mt-1 space-y-1">
            {doc.sections.map(s => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="text-[0.8125rem] font-bold leading-[1.7] text-primary-700 hover:underline"
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="flex min-w-0 flex-col gap-4 md:col-start-2 md:row-start-2">
          {doc.intro && <Body source={doc.intro} />}
          {doc.sections.map(s => (
            <Card key={s.id} id={s.id}>
              <h2 className="mb-2.5 font-display text-base font-bold leading-normal text-ink-strong">
                {s.title}
              </h2>
              <Body source={s.body} />
            </Card>
          ))}
          <p className="text-xs text-ink-muted">{formatEnactedDate(doc.enacted)} 制定</p>
        </div>
      </div>
    </Layout>
  );
}
