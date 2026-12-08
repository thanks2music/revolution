import type { ReactNode } from 'react';

import Layout from '@/components/templates/Layout';

/**
 * お問い合わせ・ご要望のページの枠 (Figma v5 B-1〜B-6)。見出しとリードの下にフォームを置く。
 * PC は 640px の列を中央に置く
 */
export default function SiteMessagePage({
  title,
  lead,
  children,
}: {
  title: string;
  lead: ReactNode;
  children: ReactNode;
}) {
  return (
    <Layout hidePt>
      <div className="w-main mx-auto flex flex-col gap-5 py-6 md:max-w-160 md:py-10">
        <h1 className="font-display text-[1.375rem] font-bold leading-[1.4] text-ink-strong">
          {title}
        </h1>
        <div className="text-[0.9375rem] leading-[1.8] text-ink-body">{lead}</div>
        {children}
      </div>
    </Layout>
  );
}
