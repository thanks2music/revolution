import Link from 'next/link';
import Image from 'next/image';
import { Suspense } from 'react';
import logo from '@/public/images/logo-horizontal.svg';
import logoCompact from '@/public/images/logo-compact.svg';
import { CATCH_COPY_SHORT } from '@/lib/site-copy';
import { siteConfig } from '@/lib/metadata';
import { HeaderAuthSlot } from '@/components/molecules/HeaderAuthSlot';
import { AuthNav } from '@/components/molecules/AuthNav';
import {
  HeaderSearchForm,
  HeaderSearchToggle,
  HeaderSearchToggleFallback,
} from '@/components/organisms/search/HeaderSearch';
import { SearchBox } from '@/components/organisms/search/SearchBox';

const navItems = [
  { name: '記事一覧', href: '/articles' },
  { name: 'About', href: '/about' },
];

export type HeaderVariant = 'home' | 'default';

/**
 * サイトのヘッダー。`variant` で出し分ける
 * - `home`: 横長のロゴ (サイト名と英語の副題) だけ。キャッチコピーは Hero に大きく出すので重ねない
 * - `default` (ホーム以外): スマホはアイコン + サイト名の小さいロゴの下に、キャッチコピー (短い版)。
 *   PC (lg 以上) はロゴの右にキャッチコピー (Figma の SP/Header・PC/Header の「ページ=下層」)。
 *   md〜lg 未満 (タブレット) はキャッチコピーを出さない: Figma に無い幅で、ナビと並べると窮屈なため
 */
const Header = ({ variant = 'default' }: { variant?: HeaderVariant }) => {
  const isHome = variant === 'home';
  const alt = `${siteConfig.name} ホーム`;
  return (
    <header className="relative border-b bg-bg-primary">
      <div className="w-main mx-auto flex items-center justify-between gap-4 py-5 md:py-7">
        <div className="flex min-w-0 flex-col gap-1 lg:flex-row lg:items-center lg:gap-5">
          <Link href="/" className="flex w-fit">
            {/*
              画像だけのリンクなので、名前は alt に持たせる (HTML の仕様。aria-label だと画像が
              読み込めないときに文字が残らない)。フッターのロゴと同じ名前にする。
              高さはモバイル 34px・PC 42px。ヘッダーの高さはメニューボタン (40px、md 未満) と
              AuthNav (44px、md 以上) が決めるので、42px にするのは md から (sm だと 640〜767px
              でヘッダーが伸びる)。LCP ではないので Next.js の preload は付けず eager にする
              (React は遅延読み込みでない img の preload を SSR で自動で出す)。
            */}
            {isHome ? (
              <Image src={logo} alt={alt} className="h-[34px] w-auto md:h-[42px]" loading="eager" />
            ) : (
              <>
                {/* スマホは小さいロゴ (キャッチコピーを下に置くため、英語の副題の行を省く) */}
                <Image src={logoCompact} alt={alt} className="h-[22px] w-auto md:hidden" loading="eager" />
                {/* md 以上でしか出さないので eager にしない (隠れている img も eager だと読み込まれる) */}
                <Image src={logo} alt={alt} className="hidden h-[42px] w-auto md:block" />
              </>
            )}
          </Link>
          {/* ホーム以外のモバイルは、小さいロゴ + これで約 41px (幅 320px 前後では 2 行になり、さらに伸びる) */}
          {!isHome && (
            <p className="text-[11px] leading-snug text-ink-muted md:hidden lg:block lg:text-xs">
              {CATCH_COPY_SHORT}
            </p>
          )}
        </div>

        <nav
          aria-label="グローバルナビゲーション"
          className="hidden items-center gap-6 md:flex lg:gap-9"
        >
          {navItems.map((item) => (
            <Link
              key={item.name}
              href={item.href}
              className="font-display text-sm tracking-wide text-ink-strong transition-colors hover:text-primary-600"
            >
              {item.name}
            </Link>
          ))}
          {/* Figma の PC/Header の検索欄。`/search` では今の語を入れておく (Suspense の中身は空の欄) */}
          <div className="w-48 lg:w-60">
            <Suspense fallback={<SearchBox variant="header" id="header-search" label="サイト内を検索" />}>
              <HeaderSearchForm />
            </Suspense>
          </div>
          <AuthNav />
        </nav>

        {/*
          SP の右: 虫眼鏡 → ログイン状態で替わる欄 (Figma の SP/Header)。ログイン前は南京錠の「ログイン」、
          ログイン済みは ≡、取得するまではスケルトン。ログイン後のベルは one-more-time #403 で ≡ の左に足す
        */}
        <div className="flex items-center gap-1 md:hidden">
          <Suspense fallback={<HeaderSearchToggleFallback />}>
            <HeaderSearchToggle />
          </Suspense>
          <HeaderAuthSlot />
        </div>
      </div>
    </header>
  );
};

export default Header;
