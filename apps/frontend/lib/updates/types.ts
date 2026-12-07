/**
 * アップデート情報の種類と、一覧の絞り込み (Figma v5 C-1)。`fs` を使わないので、クライアントの部品からも読める。
 */

/** 種類 (frontmatter の `type`) と、画面に出す名前。並びは一覧のチップの順 */
export const UPDATE_TYPES = {
  feature: '新機能',
  improvement: '改善',
  fix: '不具合の修正',
  maintenance: 'メンテナンス',
} as const;

export type UpdateType = keyof typeof UPDATE_TYPES;

/** 一覧に出す 1 件 (本文は持たない) */
export type UpdateSummary = {
  slug: string;
  /** YYYY-MM-DD */
  date: string;
  type: UpdateType;
  title: string;
  summary: string;
};

/** 一覧で最初に出す件数。これより多い時だけ「もっと見る」を出す */
export const UPDATES_PAGE_SIZE = 10;

/** 種類で絞る。`all` なら全部 (並びは変えない) */
export function filterUpdates<T extends Pick<UpdateSummary, 'type'>>(
  items: readonly T[],
  type: UpdateType | 'all'
): T[] {
  return type === 'all' ? [...items] : items.filter(item => item.type === type);
}

/** `2026-12-08` → `2026.12.08` (Figma の日付の書き方) */
export function formatUpdateDate(date: string): string {
  return date.replaceAll('-', '.');
}
