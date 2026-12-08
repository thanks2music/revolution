import type { Metadata } from 'next';
import Link from 'next/link';

import SiteMessagePage from '@/components/templates/SiteMessagePage';
import { getCachedUser } from '@/lib/auth/current-user';
import { siteConfig } from '@/lib/metadata';

import { ContactForm } from './ContactForm';

/**
 * お問い合わせ (Figma v5 B-1〜B-3、one-more-time #288)。ログインしていなくても送れる。
 * ログイン中は登録のメールアドレスを入れておく。検索には出さない
 */
export const metadata: Metadata = {
  title: 'お問い合わせ',
  description: `${siteConfig.name}運営事務局へのお問い合わせのフォームです。`,
  robots: { index: false, follow: false },
};

export default async function ContactPage() {
  const { data } = await getCachedUser().catch(() => ({ data: { user: null } }));
  return (
    <SiteMessagePage
      title="お問い合わせ"
      lead={
        <>
          <p>
            {siteConfig.name}
            運営事務局への連絡はこちらから。サイトへのご要望・不具合の報告・載せてほしい開催は「ご要望・不具合の報告」へお送りください。
          </p>
          <p className="mt-2">
            <Link href="/feedback" className="font-bold text-primary-700 hover:underline">
              ご要望・不具合の報告はこちら ›
            </Link>
          </p>
        </>
      }
    >
      <ContactForm memberEmail={data.user?.email ?? null} />
    </SiteMessagePage>
  );
}
