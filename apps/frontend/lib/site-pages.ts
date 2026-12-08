import { siteConfig } from '@/lib/metadata';

/**
 * サイトの案内のページ (Figma v5 のフッター `153:414` の各ページ)。フッター・サイトについて (`/about`)・規約の本文 (`SitePageLink`) が使う。
 * `href` が無いページはまだ無いので、リンクにせず名前だけを出す。ページができたら、ここに `href` を足す
 * (足せば両方に効く)
 */
export const SITE_PAGES = {
  about: { name: `${siteConfig.name}について`, href: '/about' },
  terms: { name: '利用規約', href: '/terms' },
  privacy: { name: 'プライバシーポリシー', href: '/privacy' },
  guidelines: { name: '投稿ガイドライン', href: '/guidelines' },
  contact: { name: 'お問い合わせ', href: '/contact' },
  updates: { name: 'アップデート情報', href: '/updates' },
  feedback: { name: 'ご要望・不具合の報告', href: '/feedback' },
} as const satisfies Record<string, { name: string; href?: string }>;

export type SitePageKey = keyof typeof SITE_PAGES;
