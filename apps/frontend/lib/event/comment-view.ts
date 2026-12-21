/**
 * 企画のコメントの表示の決まり (Layer 1、純粋関数)。ブラウザの部品が使う。
 */

import { diffInDays, todayInJst } from '@/lib/occurrence/status';

/** 企画のページのコメントの欄のアンカー (管理画面からのリンクと共通) */
export { EVENT_COMMENTS_ANCHOR } from '@revolution/schemas/event-comment';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * コメントの時刻 (「3時間前」「昨日」「2日前」「1週間前」、4 週間を過ぎたら日付)。1 日を過ぎたら、日本時間の暦の日の差で
 * 言う (47 時間前でも一昨日なら「2日前」)。日付はサーバーとブラウザで時間帯が違っても、日本時間で数える
 *
 * @param now 今の時刻。null はまだ分からない時 (サーバーで描く時。ISR のページは描いた時刻のままで、
 *   相対の言い方だとずれるので、日本時間の日付だけを出す)
 */
export function formatCommentTime(createdAt: string, now: number | null): string {
  const time = new Date(createdAt).getTime();
  const day = todayInJst(new Date(time));
  const [year, month, date] = day.split('-').map(Number);
  if (now === null) return `${month}月${date}日`;

  const diff = Math.max(0, now - time);
  if (diff < MINUTE) return 'たった今';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}分前`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}時間前`;
  const today = todayInJst(new Date(now));
  const days = Math.max(1, diffInDays(day, today));
  if (days === 1) return '昨日';
  if (days < 7) return `${days}日前`;
  if (days < 28) return `${Math.floor(days / 7)}週間前`;
  return year === Number(today.slice(0, 4))
    ? `${month}月${date}日`
    : `${year}年${month}月${date}日`;
}

/**
 * 「もっと見る」で読んだページを、今の一覧の後ろに足す。読み飛ばす件数で数えるので、間に書かれたコメントで
 * ページの境がずれ、同じコメントがもう一度来ることがある。もう出している物は除く
 */
export function mergeCommentPages<T extends { id: number }>(current: T[], next: T[]): T[] {
  const shown = new Set(current.map(comment => comment.id));
  return [...current, ...next.filter(comment => !shown.has(comment.id))];
}

/** 「もっと見る (残り N件)」の N。total はサーバーの件数、read はサーバーから読んだ行の数 */
export function remainingComments(total: number, read: number): number {
  return Math.max(0, total - read);
}
