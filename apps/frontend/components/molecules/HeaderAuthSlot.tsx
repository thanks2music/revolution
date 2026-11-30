'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Lock } from 'lucide-react';

import { useAuthNav } from '@/components/molecules/AuthNavProvider';
import { MobileNavDisclosure } from '@/components/molecules/MobileNavDisclosure';
import { Skeleton } from '@/components/ui/skeleton';
import { loginHref } from '@/lib/auth/login-href';

/**
 * SP のヘッダーの右端 (Figma の SP/Header の「ログイン=前 / 済み / 読み込み中」)。
 *
 * - 読み込み中: 同じ大きさのスケルトン。取得の前に「ログイン」を出すと、ログイン済みの人にも一瞬見える
 * - 未ログイン: 南京錠の下に「ログイン」(食べログ・Retty と同じ形)。ログインと登録を兼ねる /login へ、
 *   今のページ (クエリも) を next に入れて送る。≡ は出さない (記事・マイページは下のタブ、About はフッターにある)
 * - ログイン済み: ≡ のメニュー
 *
 * 欄は固定幅で右寄せにし、どの状態でも虫眼鏡の位置を変えない (Figma の SP/Header の「ログインの欄」)。
 * Figma の幅 84px はログイン済みの ベル + ≡ の分。ベルはまだ無い (one-more-time #403) ので、今は
 * 南京錠・≡・スケルトンが同じ 44px に収まる幅にしている。84px を先に取ると、幅 390px でもロゴの下の
 * キャッチコピーが 2 行に折れてヘッダーが高くなる。ベルを足す時に 84px へ広げる。
 */
export function HeaderAuthSlot() {
  return (
    <div className="flex h-10 w-11 items-center justify-end gap-1 md:hidden">
      <SlotContent />
    </div>
  );
}

function SlotContent() {
  const { status } = useAuthNav();

  if (status === 'authed') return <MobileNavDisclosure />;

  if (status === 'guest') {
    // クエリ (検索の語など) も戻り先に入れる。useSearchParams は静的に描いたページで Suspense が要るので、
    // 読めるまではパスだけの行き先にしておく (見た目は同じ)
    return (
      <Suspense fallback={<GuestLoginLink />}>
        <GuestLoginLinkWithQuery />
      </Suspense>
    );
  }

  return <Skeleton className="size-full rounded-full" />;
}

function GuestLoginLinkWithQuery() {
  return <GuestLoginLink search={useSearchParams().toString()} />;
}

/** 南京錠の下に「ログイン」(食べログ・Retty と同じ形) */
function GuestLoginLink({ search }: { search?: string }) {
  const pathname = usePathname();
  return (
    <Link
      href={loginHref(pathname, search)}
      className="flex size-full flex-col items-center justify-center gap-px rounded-lg text-ink-strong transition-colors hover:bg-bg-tinted"
    >
      <Lock aria-hidden="true" className="size-5" strokeWidth={2} />
      <span className="font-display text-[10px] leading-3 font-bold">ログイン</span>
    </Link>
  );
}
