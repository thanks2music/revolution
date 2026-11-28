import Link from 'next/link';

import type { ImageReportQueueItem, ReportQueueItem } from '@revolution/reviews/reports';

import {
  agoLabel,
  imageReportReasonsLabel,
  reportReasonsLabel,
  reviewStateLabel,
} from '@/lib/moderation/format';

type Row =
  | { kind: 'review'; at: string; item: ReportQueueItem }
  | { kind: 'image'; at: string; item: ImageReportQueueItem };

/**
 * 通報の一覧 (Figma 16 `86:245`・16-PC `88:437`、画像の通報は ⑧ `217:432`)。口コミの通報とプロフィール画像の
 * 通報 (#172) を、最初の通報が古い順に並べる。PC では確認の画面の左に出し、開いている物を強調する
 */
export function ReportList({
  items,
  imageItems = [],
  selected,
  now = new Date(),
}: {
  items: ReportQueueItem[];
  imageItems?: ImageReportQueueItem[];
  /** 開いている物 (口コミの ID か、画像の通報の会員の ID) */
  selected?: { kind: 'review'; id: number } | { kind: 'image'; id: string };
  now?: Date;
}) {
  const rows: Row[] = [
    ...items.map(item => ({ kind: 'review' as const, at: item.firstReportedAt, item })),
    ...imageItems.map(item => ({ kind: 'image' as const, at: item.firstReportedAt, item })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  return (
    <div>
      {rows.length === 0 ? (
        <p className="px-4 pt-6 pb-2 text-[13px] text-ink-body">未処理の通報はありません。</p>
      ) : (
        <ul>
          {rows.map(row =>
            row.kind === 'review' ? (
              <ReportRow
                key={`review:${row.item.reviewId}`}
                href={`/reports/${row.item.reviewId}`}
                current={selected?.kind === 'review' && selected.id === row.item.reviewId}
                badge={`通報 ${row.item.reportCount} 件`}
                reasons={reportReasonsLabel(row.item.reasons)}
                title={[row.item.eventName, row.item.venueName].filter(Boolean).join(' ')}
                meta={`${reviewStateLabel(row.item.status)} ・ 最初の通報 ${agoLabel(row.item.firstReportedAt, now)}`}
              />
            ) : (
              <ReportRow
                key={`image:${row.item.profileId}`}
                href={`/reports/profiles/${row.item.profileId}`}
                current={selected?.kind === 'image' && selected.id === row.item.profileId}
                badge={`画像の通報 ${row.item.reportCount} 件`}
                reasons={imageReportReasonsLabel(row.item.reasons)}
                title={`${row.item.name} さんのプロフィール画像`}
                meta={`${row.item.hasImage ? '公開中' : '今は画像なし'} ・ 最初の通報 ${agoLabel(row.item.firstReportedAt, now)}`}
              />
            )
          )}
        </ul>
      )}
      <p className="px-4 pt-5 pb-7 text-[11px] text-ink-muted">
        非公開にした口コミは、投稿者のマイページに理由つきで出ます。画像を外すと本人は頭文字に戻り、以後は画像を設定できません。
      </p>
    </div>
  );
}

function ReportRow({
  href,
  current,
  badge,
  reasons,
  title,
  meta,
}: {
  href: string;
  current: boolean;
  badge: string;
  reasons: string;
  title: string;
  meta: string;
}) {
  return (
    <li>
      <Link
        href={href}
        aria-current={current ? 'page' : undefined}
        className="flex items-center gap-3 border-b border-line-soft px-4 py-3.5 hover:bg-surface-subtle aria-[current=page]:bg-info-surface"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-1.5">
            <span className="shrink-0 rounded bg-danger-surface px-1.5 py-0.5 text-[11px] font-bold text-danger">
              {badge}
            </span>
            <span className="truncate text-[11px] text-ink-body">{reasons}</span>
          </span>
          <span className="truncate text-[13px] font-bold text-ink-strong">{title}</span>
          <span className="text-[11px] text-ink-muted">{meta}</span>
        </span>
        <span aria-hidden className="text-lg text-ink-muted">
          ›
        </span>
      </Link>
    </li>
  );
}
