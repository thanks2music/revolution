import type { Metadata } from 'next';

import SiteMessagePage from '@/components/templates/SiteMessagePage';
import { siteConfig } from '@/lib/metadata';

import { FeedbackForm } from './FeedbackForm';

/**
 * ご要望・不具合の報告 (Figma v5 B-4〜B-6、one-more-time #288)。ログインしていなくても送れる。検索には出さない
 */
export const metadata: Metadata = {
  title: 'ご要望・不具合の報告',
  description: `${siteConfig.name}へのご要望・不具合の報告・載せてほしい開催を送るフォームです。`,
  robots: { index: false, follow: false },
};

export default function FeedbackPage() {
  return (
    <SiteMessagePage
      title="ご要望・不具合の報告"
      lead={
        <p>
          {siteConfig.name}
          をもっと使いやすくするための声をお待ちしています。お返事はしていませんが、いただいた声は運営事務局が目を通し、改善の参考にします。
        </p>
      }
    >
      <FeedbackForm />
    </SiteMessagePage>
  );
}
