import Link from 'next/link';
import Image from 'next/image';
import { Suspense } from 'react';
import logo from '@/public/images/logo-horizontal.svg';
import logoCompact from '@/public/images/logo-compact.svg';
import { CATCH_COPY_SHORT } from '@/lib/site-copy';
import { siteConfig } from '@/lib/metadata';
import { HeaderAuthSlot } from '@/components/molecules/HeaderAuthSlot';
import { AuthNav } from '@/components/molecules/AuthNav';
import { PcNav } from '@/components/molecules/PcNav';
import {
  HeaderSearchForm,
  HeaderSearchToggle,
  HeaderSearchToggleFallback,
} from '@/components/organisms/search/HeaderSearch';
import { SearchBox } from '@/components/organisms/search/SearchBox';

export type HeaderVariant = 'home' | 'default';

/**
 * サイトのヘッダー。`variant` で出し分ける
 * - `home`: 横長のロゴ (サイト名と英語の副題) だけ。キャッチコピーは Hero に大きく出すので重ねない
 * - `default` (ホーム以外): スマホはアイコン + サイト名の小さいロゴの下に、キャッチコピー (短い版)。
 *   PC はロゴの右にキャッチコピー (Figma の SP/Header・PC/Header の「ページ=下層」)
 *
 * PC (md 以上) の並びは Figma の PC/Header (外枠 1280・中身 1200・高さ 64): ロゴ・(キャッチコピー)・
 * 探す ▾・新着記事・口コミを書く・マイページ (ログイン済みだけ)、右に検索欄 (ホーム 320 / 下層 272) と
 * ログインの欄 (110)。下層の検索欄は Figma では 248 だが、案内文が 13px の Figma に対して実装は 14px で、
 * 248 では「…で検索」の最後が切れるので 272 にしている。ヘッダーだけ本文の幅 (w-main、最大 1050) より
 * 広くして、Figma の並びを収める。
 * Figma に無い 1280 未満の幅では、溢れないように次のとおり省く:
 * - キャッチコピーは xl (1280) から
 * - 検索欄は lg (1024) から。md〜lg 未満は SP と同じ虫眼鏡 (押すとヘッダーの下に欄が開く)
 */
const Header = ({ variant = 'default' }: { variant?: HeaderVariant }) => {
  const isHome = variant === 'home';
  const alt = `${siteConfig.name} ホーム`;
  return (
    <header className="relative border-b bg-bg-primary">
      <div className="w-main mx-auto flex items-center justify-between gap-4 py-5 md:w-full md:max-w-[1280px] md:gap-7 md:px-6 md:py-3 xl:px-10">
        <div className="flex min-w-0 flex-col gap-1 md:flex-row md:items-center md:gap-7">
          <Link href="/" className="flex w-fit shrink-0">
            {/*
              画像だけのリンクなので、名前は alt に持たせる (HTML の仕様。aria-label だと画像が
              読み込めないときに文字が残らない)。フッターのロゴと同じ名前にする。
              高さはモバイル 34px・PC 32px (Figma の PC/Header)。ヘッダーの高さは、SP はメニューの
              ボタン (40px)、PC は「⋯」(40px) と上下の余白 12px で決まる (64px)。LCP ではないので
              Next.js の preload は付けず eager にする (React は遅延読み込みでない img の preload を
              SSR で自動で出す)。
            */}
            {isHome ? (
              <Image src={logo} alt={alt} className="h-[34px] w-auto md:h-8" loading="eager" />
            ) : (
              <>
                {/* スマホは小さいロゴ (キャッチコピーを下に置くため、英語の副題の行を省く) */}
                <Image
                  src={logoCompact}
                  alt={alt}
                  className="h-[22px] w-auto md:hidden"
                  loading="eager"
                />
                {/* md 以上でしか出さないので eager にしない (隠れている img も eager だと読み込まれる) */}
                <Image src={logo} alt={alt} className="hidden h-8 w-auto md:block" />
              </>
            )}
          </Link>
          {/* ホーム以外のモバイルは、小さいロゴ + これで約 41px (幅 320px 前後では 2 行になり、さらに伸びる) */}
          {!isHome && (
            <p className="text-[11px] leading-snug text-ink-muted md:hidden xl:block xl:shrink-0 xl:text-xs">
              {CATCH_COPY_SHORT}
            </p>
          )}
          <div className="hidden md:block">
            <PcNav />
          </div>
        </div>

        {/*
          右: 虫眼鏡 (lg 未満) か検索欄 (lg 以上) → ログインの欄。
          SP はログイン前が南京錠の「ログイン」、ログイン済みが ≡ (HeaderAuthSlot)。
          PC はログイン前が角丸の「ログイン」、ログイン済みが「⋯」(AuthNav)。どちらも取得するまではスケルトン。
          ログイン後のベルは one-more-time #403 で足す
        */}
        <div className="flex shrink-0 items-center gap-1 md:gap-4 lg:gap-7">
          <div className="lg:hidden">
            <Suspense fallback={<HeaderSearchToggleFallback />}>
              <HeaderSearchToggle />
            </Suspense>
          </div>
          {/* Figma の PC/Header の検索欄。`/search` では今の語を入れておく (Suspense の中身は空の欄) */}
          <div className={`hidden lg:block ${isHome ? 'w-80' : 'w-68'}`}>
            <Suspense
              fallback={<SearchBox variant="header" id="header-search" label="サイト内を検索" />}
            >
              <HeaderSearchForm />
            </Suspense>
          </div>
          <div className="hidden md:block">
            <AuthNav />
          </div>
          <HeaderAuthSlot />
        </div>
      </div>
    </header>
  );
};

export default Header;
