import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import Layout from '@/components/templates/Layout';
import { SiteTextBody } from '@/components/molecules/SiteTextBody';
import { UpdateTypeBadge } from '@/components/molecules/updates/UpdateTypeBadge';
import { generateContentMetadata } from '@/lib/metadata';
import { loadUpdate, loadUpdates } from '@/lib/updates/posts';
import { formatUpdateDate } from '@/lib/updates/types';
import type { PageProps } from '@/types/page-props';

type Props = PageProps<{ slug: string }>;

// ファイルの無い slug は作らず 404 にする
export const dynamicParams = false;

export function generateStaticParams() {
  return loadUpdates().map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = loadUpdate((await params).slug);
  if (!post) return {};
  return generateContentMetadata({
    title: post.title,
    description: post.summary,
    path: `/updates/${post.slug}`,
  });
}

/** アップデート情報の 1 件 (Figma v5 C-2、PC `161:1868`) */
export default async function Page({ params }: Props) {
  const post = loadUpdate((await params).slug);
  if (!post) notFound();

  return (
    <Layout hidePt>
      <div className="w-main mx-auto flex max-w-[720px] flex-col gap-4 py-6 md:py-8">
        <Link
          href="/updates"
          className="self-start text-xs font-bold text-primary-700 hover:underline"
        >
          ‹ アップデート情報
        </Link>
        <span className="flex items-center gap-2">
          <time dateTime={post.date} className="font-numeric text-xs text-ink-muted tabular-nums">
            {formatUpdateDate(post.date)}
          </time>
          <UpdateTypeBadge type={post.type} />
        </span>
        <h1 className="font-display text-[1.375rem] font-bold leading-[1.4] text-ink-strong">
          {post.title}
        </h1>
        <article className="rounded-2xl border border-(--line-soft) bg-bg-elevated p-5">
          <SiteTextBody source={post.body} />
        </article>
        <Link
          href="/updates"
          className="rounded-2xl border border-(--line-soft) bg-bg-elevated py-3.5 text-center text-sm font-bold text-ink-strong transition-colors hover:border-primary-500"
        >
          一覧へ戻る
        </Link>
      </div>
    </Layout>
  );
}
