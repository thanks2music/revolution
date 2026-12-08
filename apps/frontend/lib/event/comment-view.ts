/**
 * 企画のコメントの表示の決まり (Layer 1、純粋関数)。ブラウザの部品が使う。
 */

import type { EventComment } from './comment-types';

/** 企画のページのコメントの欄のアンカー (右の列のジャンプと、ログインの後の戻り先) */
export const EVENT_COMMENTS_ANCHOR = 'comments';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 日本時間の年・月・日 (サーバーとブラウザで時間帯が違っても同じ日にする) */
function japanDate(time: number): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date(time));
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

/** 暦の日の通し番号 (日の差を数えるため) */
function dayNumber(date: { year: number; month: number; day: number }): number {
  return Date.UTC(date.year, date.month - 1, date.day) / DAY;
}

/**
 * コメントの時刻 (「3時間前」「昨日」「2日前」「1週間前」、4 週間を過ぎたら日付)。
 *
 * @param now 今の時刻。null はまだ分からない時 (サーバーで描く時。ISR のページは描いた時刻のままで、
 *   相対の言い方だとずれるので、日本時間の日付だけを出す)
 */
export function formatCommentTime(createdAt: string, now: number | null): string {
  const time = new Date(createdAt).getTime();
  const date = japanDate(time);
  if (now === null) return `${date.month}月${date.day}日`;

  const diff = Math.max(0, now - time);
  if (diff < MINUTE) return 'たった今';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}分前`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}時間前`;
  // 1 日を過ぎたら、日本時間の暦の日の差で言う (47 時間前でも一昨日なら「2日前」)
  const days = dayNumber(japanDate(now)) - dayNumber(date) || 1;
  if (days === 1) return '昨日';
  if (days < 7) return `${days}日前`;
  if (days < 28) return `${Math.floor(days / 7)}週間前`;
  return date.year === japanDate(now).year
    ? `${date.month}月${date.day}日`
    : `${date.year}年${date.month}月${date.day}日`;
}

/**
 * 「もっと見る」で読んだページを、今の一覧の後ろに足す。読み飛ばす件数で数えるので、間に書かれたコメントで
 * ページの境がずれ、同じコメントがもう一度来ることがある。もう出している物は除く
 */
export function mergeCommentPages(current: EventComment[], next: EventComment[]): EventComment[] {
  const shown = new Set(current.map(comment => comment.id));
  return [...current, ...next.filter(comment => !shown.has(comment.id))];
}

/** 「もっと見る (残り N件)」の N。total はサーバーの件数、read はサーバーから読んだ行の数 */
export function remainingComments(total: number, read: number): number {
  return Math.max(0, total - read);
}
