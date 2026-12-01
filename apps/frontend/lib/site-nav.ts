/**
 * ヘッダーのメニューの項目 (Figma の SP/Menu と、PC の「探す ▾」「⋯」は同じ項目)。SP のメニュー
 * (`MobileNavDisclosure`) と、PC のナビ (`PcNav`)・「⋯」(`AuthNav`) が使う。
 * 「探す」の行き先はホームの「探す」のカード (`ExploreBlock`) と同じ。メニューには Figma どおり、
 * カードの 4 つのうち「会場で探す」を除いた 3 つを出す。
 *
 * `preparing: true` は、デザインはあるがまだ作っていない機能やページ (用語「準備中」)。押せない灰色の
 * 項目として、名前の後ろに「(準備中)」を付けて出す。作ったら `href` を書いて `preparing` を外す。
 */
export type SiteNavItem = { name: string; href: string; preparing?: false };
export type PreparingNavItem = { name: string; preparing: true };

export const EXPLORE_ITEMS: readonly SiteNavItem[] = [
  { name: '作品で探す', href: '/titles' },
  { name: 'エリアで探す', href: '/areas' },
  { name: '企画で探す', href: '/events' },
];

/** 「探す」の後に並ぶ、見出しの無い項目 */
export const MAIN_ITEMS: readonly SiteNavItem[] = [
  { name: '新着記事', href: '/articles' },
  { name: '口コミを書く', href: '/review' },
];

/** ログイン済みの「アカウント」の項目。ログアウトは押した時の処理があるので、ここには入れない */
export const ACCOUNT_ITEMS: readonly (SiteNavItem | PreparingNavItem)[] = [
  { name: '自分の口コミ', href: '/mypage#own-reviews' },
  { name: 'アカウント管理', href: '/mypage#account' },
  { name: '2 段階認証', preparing: true },
];

export const PREPARING_SUFFIX = ' (準備中)';
