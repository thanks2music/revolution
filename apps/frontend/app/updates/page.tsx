import type { Metadata } from 'next';

import Layout from '@/components/templates/Layout';
import { UpdatesList } from '@/components/molecules/updates/UpdatesList';
import { generateContentMetadata, siteConfig } from '@/lib/metadata';
import { loadUpdates } from '@/lib/updates/posts';

const DESCRIPTION = `${siteConfig.name}の新しい機能・改善・不具合の修正・メンテナンスのお知らせです。`;

export const metadata: Metadata = generateContentMetadata({
  title: 'アップデート情報',
  description: DESCRIPTION,
  path: '/updates',
});

/** アップデート情報の一覧 (Figma v5 C-1、PC `161:1787`)。新しい順に並べ、種類で絞り込める */
export default function Page() {
  // 一覧に本文は要らないので、クライアントの部品へは見出しの情報だけを渡す
  const items = loadUpdates().map(({ body: _body, ...summary }) => summary);
  return (
    <Layout hidePt>
      <div className="w-main mx-auto flex max-w-[760px] flex-col gap-4 py-6 md:py-8">
        <h1 className="font-display text-[1.375rem] font-bold leading-[1.4] text-ink-strong">
          アップデート情報
        </h1>
        <p className="text-sm leading-[1.75] text-ink-body">{DESCRIPTION}</p>
        <UpdatesList items={items} />
      </div>
    </Layout>
  );
}
