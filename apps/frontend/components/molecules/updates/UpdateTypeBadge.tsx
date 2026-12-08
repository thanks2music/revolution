import { UPDATE_TYPES, type UpdateType } from '@/lib/updates/types';

/** 種類ごとの色 (Figma v5 C-1: 新機能は緑・改善は青・不具合の修正は黄・メンテナンスは灰) */
const typeStyle: Record<UpdateType, string> = {
  feature: 'bg-success-surface text-success-ink',
  improvement: 'bg-bg-tinted text-primary-700',
  fix: 'bg-days-soon text-ink-strong',
  maintenance: 'bg-status-scheduled-surface text-status-scheduled-ink',
};

export function UpdateTypeBadge({ type }: { type: UpdateType }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 font-display text-[0.6875rem] font-bold leading-normal ${typeStyle[type]}`}
    >
      {UPDATE_TYPES[type]}
    </span>
  );
}
