'use client';

import Link from 'next/link';
import { useState } from 'react';

import { UpdateTypeBadge } from '@/components/molecules/updates/UpdateTypeBadge';
import { toDotDate } from '@/lib/date';
import {
  UPDATE_TYPES,
  UPDATES_PAGE_SIZE,
  filterUpdates,
  type UpdateSummary,
  type UpdateType,
} from '@/lib/updates/types';

const FILTERS: { value: UpdateType | 'all'; label: string }[] = [
  { value: 'all', label: 'すべて' },
  ...(Object.entries(UPDATE_TYPES) as [UpdateType, string][]).map(([value, label]) => ({
    value,
    label,
  })),
];

/**
 * アップデート情報の一覧 (Figma v5 C-1)。種類のチップでの絞り込みと「もっと見る」は、画面の中だけで行う。
 * 絞り込みの URL を作らないのは、bot が絞り込みの URL を辿り続けて費用が増えた /search の教訓から
 */
export function UpdatesList({ items }: { items: UpdateSummary[] }) {
  const [type, setType] = useState<UpdateType | 'all'>('all');
  const [expanded, setExpanded] = useState(false);

  const filtered = filterUpdates(items, type);

  return (
    <>
      <div role="group" aria-label="種類で絞り込む" className="flex flex-wrap gap-2">
        {FILTERS.map(filter => {
          const active = filter.value === type;
          return (
            <button
              key={filter.value}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setType(filter.value);
                setExpanded(false);
              }}
              className={`rounded-full border px-3.5 py-1.5 text-xs transition-colors ${
                active
                  ? 'border-primary-700 bg-bg-tinted font-bold text-primary-700'
                  : 'border-(--line-soft) bg-bg-elevated text-ink-body hover:border-primary-500'
              }`}
            >
              {filter.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <p role="status" className="py-6 text-sm text-ink-muted">
          この種類のお知らせは、まだありません。
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {/* 上限より後ろも HTML には出し、hidden で隠す (JavaScript の無い bot にも全件のリンクを見せるため) */}
          {filtered.map((item, i) => (
            <li key={item.slug} hidden={!expanded && i >= UPDATES_PAGE_SIZE}>
              <Link
                href={`/updates/${item.slug}`}
                className="block rounded-2xl border border-(--line-soft) bg-bg-elevated p-4 transition-colors hover:border-primary-500"
              >
                <span className="flex items-center gap-2">
                  <time
                    dateTime={item.date}
                    className="font-numeric text-xs text-ink-muted tabular-nums"
                  >
                    {toDotDate(item.date)}
                  </time>
                  <UpdateTypeBadge type={item.type} />
                </span>
                <span className="mt-1.5 block font-display text-[0.9375rem] font-bold leading-normal text-ink-strong">
                  {item.title}
                </span>
                <span className="mt-1 block truncate text-xs leading-[1.7] text-ink-body">
                  {item.summary}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {!expanded && filtered.length > UPDATES_PAGE_SIZE && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="self-start text-sm font-bold text-primary-700 hover:underline"
        >
          もっと見る
        </button>
      )}
    </>
  );
}
