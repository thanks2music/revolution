import { siteConfig } from '@/lib/metadata';

/**
 * サイトの案内のページ (Figma v5 のフッター `153:414` の各ページ)。フッターとサイトについて (`/about`) が使う。
 * `href` が無いページはまだ無いので、リンクにせず名前だけを出す。ページができたら、ここに `href` を足す
 * (足せば両方に効く)
 */
export const SITE_PAGES = {
  about: { name: `${siteConfig.name}について`, href: '/about' },
  terms: { name: '利用規約' },
  privacy: { name: 'プライバシーポリシー' },
  guidelines: { name: '投稿ガイドライン' },
  contact: { name: 'お問い合わせ' },
  updates: { name: 'アップデート情報' },
  feedback: { name: 'ご要望・不具合の報告' },
} as const satisfies Record<string, { name: string; href?: string }>;

export type SitePageKey = keyof typeof SITE_PAGES;
