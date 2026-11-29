import Link from 'next/link';

import { reviewPickerPathFor } from '@/lib/reviews/paths';

/**
 * 口コミが 0 件の時のカード (Figma 4 作品ハブの「口コミ 0件のときの姿」`7:239`、⑨ 口コミの一覧の 0 件、
 * one-more-time #173)。書く開催を選ぶ画面へ送る
 */
export function ReviewsEmptyCard({
  title,
  note,
  href,
}: {
  title: string;
  note: string;
  href: string;
}) {
  return (
    <div
      data-testid="reviews-empty"
      className="flex flex-col items-center gap-1 rounded-2xl border border-(--line-soft) bg-bg-elevated px-4 py-5 text-center"
    >
      <p className="text-sm font-bold text-ink-strong">{title}</p>
      <p className="text-xs text-ink-muted">{note}</p>
      <Link href={href} className="mt-2 text-sm font-bold text-primary-700 hover:underline">
        行った開催を選んで口コミを書く →
      </Link>
    </div>
  );
}

/** 作品の口コミが 0 件の時 (#4 と作品の口コミの一覧)。書く開催を選ぶ画面を作品名で絞って開く */
export function TitleReviewsEmpty({ titleName }: { titleName: string }) {
  return (
    <ReviewsEmptyCard
      title="この作品の口コミはまだありません"
      note="行った会場のページから、最初の口コミを書けます。"
      href={reviewPickerPathFor(titleName)}
    />
  );
}
