/**
 * サイトについて `/about` (Figma v5 `129:332`、2026-11-29)。
 *
 * 記事を AI が書いていること、口コミを審査していること、運営者を明記する。
 * まだページの無い所 (お問い合わせ・利用規約・プライバシーポリシー・アップデート情報・投稿ガイドライン・
 * ご要望・不具合の報告) は、リンクにせず名前だけを出す。ページができたらリンクにする
 */
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { BookOpenText, Search, Star, type LucideIcon } from 'lucide-react';

import Layout from '@/components/templates/Layout';
import { generateContentMetadata, siteConfig } from '@/lib/metadata';
import { CATCH_COPY_LONG_TEXT } from '@/lib/site-copy';
import { SITE_PAGES, type SitePageKey } from '@/lib/site-pages';
import logo from '@/public/images/logo-compact.svg';

const SITE = siteConfig.name;
const SUMMARY = `${SITE}は、アニメのコラボカフェ・ポップアップストア・展示会などのコラボイベントを探して、行った人の口コミを残せるサイトです。`;

export const metadata: Metadata = generateContentMetadata({
  title: `${SITE}について`,
  description: SUMMARY,
  path: '/about',
});

const features: { title: string; body: string; Icon: LucideIcon; iconClass: string }[] = [
  {
    title: '探す',
    body: '作品・エリア・会場から、いま開催中・これから始まるイベントを探せます。',
    Icon: Search,
    iconClass: 'bg-bg-tinted text-primary-600',
  },
  {
    title: '口コミを読む・書く',
    body: '行った人の星・入り方・使った金額・写真が、次に行く人の手がかりになります。',
    Icon: Star,
    iconClass: 'bg-accent-yellow/40 text-accent-yellow-deep',
  },
  {
    title: '記事を読む',
    body: 'コラボの内容・メニュー・特典を、記事でまとめて読めます。',
    Icon: BookOpenText,
    iconClass: 'bg-success-surface text-success-ink',
  },
];

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-(--line-soft) bg-bg-elevated p-4 md:p-5">
      {children}
    </div>
  );
}

/** サイトの案内のページ。ページがあればリンク、まだ無ければ (押せる色にもせず) 名前だけを出す */
function SitePageLink({ page, label }: { page: SitePageKey; label?: string }) {
  const { name, href } = SITE_PAGES[page] as { name: string; href?: string };
  const text = label ?? name;
  return href ? (
    <Link href={href} className="font-bold text-primary-600 hover:underline">
      {text}
    </Link>
  ) : (
    <span className="font-bold text-ink-strong">{text}</span>
  );
}

export default function AboutPage() {
  return (
    <Layout hidePt>
      <section className="bg-bg-tinted">
        <div className="w-main mx-auto py-8 md:py-12">
          <Image src={logo} alt={SITE} className="h-8 w-auto md:h-10" />
          <h1 className="mt-4 font-display text-xl font-black leading-snug text-ink-strong md:text-3xl">
            {CATCH_COPY_LONG_TEXT}
          </h1>
          <p className="mt-3 max-w-prose text-sm leading-relaxed text-ink-body md:text-base">
            {SUMMARY}
          </p>
        </div>
      </section>

      <div className="w-main mx-auto flex flex-col gap-8 py-8 md:py-12">
        <section>
          <h2 className="mb-3 font-display text-lg font-black text-ink-strong">
            {SITE}でできること
          </h2>
          <ul className="grid gap-3 md:grid-cols-3">
            {features.map(({ title, body, Icon, iconClass }) => (
              <li key={title}>
                <Card>
                  <div className="flex gap-3">
                    <span
                      aria-hidden="true"
                      className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${iconClass}`}
                    >
                      <Icon className="size-4" />
                    </span>
                    <div>
                      <h3 className="font-display font-bold text-ink-strong">{title}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-ink-body">{body}</p>
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="mb-3 font-display text-lg font-black text-ink-strong">記事の作り方</h2>
          <Card>
            <p className="text-sm leading-relaxed text-ink-body">
              {SITE}の記事の多くは、イベントの公式サイトの情報をもとに AI
              が書き、運営事務局が確かめてから公開しています。内容は主催者の都合で変わることがあるので、お出かけの前に公式の情報もご確認ください。
            </p>
            <p className="mt-3 text-sm">
              誤りに気づいた時は <SitePageLink page="feedback" />
            </p>
          </Card>
        </section>

        <section>
          <h2 className="mb-3 font-display text-lg font-black text-ink-strong">口コミの審査</h2>
          <Card>
            <p className="text-sm leading-relaxed text-ink-body">
              口コミは、公開の前に AI が投稿ガイドラインに沿っているかを確かめます。AI
              が判断に迷った物と、公開の後に通報された物は、運営事務局が確かめます。
            </p>
            <p className="mt-3 text-sm">
              <SitePageLink page="guidelines" />
            </p>
          </Card>
        </section>

        <section>
          <h2 className="mb-3 font-display text-lg font-black text-ink-strong">運営者</h2>
          <Card>
            <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-3 text-sm">
              <dt className="text-ink-muted">運営者</dt>
              <dd className="text-ink-strong">{SITE}運営事務局</dd>
              <dt className="text-ink-muted">お問い合わせ</dt>
              <dd>
                <SitePageLink page="contact" label="お問い合わせフォーム" />
              </dd>
              <dt className="text-ink-muted">規約</dt>
              <dd>
                <SitePageLink page="terms" /> ・ <SitePageLink page="privacy" />
              </dd>
              <dt className="text-ink-muted">お知らせ</dt>
              <dd>
                <SitePageLink page="updates" />
              </dd>
            </dl>
          </Card>
        </section>
      </div>
    </Layout>
  );
}
