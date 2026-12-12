import { describe, expect, it } from '@jest/globals';

import type { EventComment } from '@/lib/event/comment-types';
import { formatCommentTime, mergeCommentPages, remainingComments } from '@/lib/event/comment-view';

/**
 * `lib/event/comment-view.ts` (Layer 1): how the comment list shows times and joins pages.
 */

const JST = (iso: string) => new Date(`${iso}+09:00`).getTime();

describe('formatCommentTime', () => {
  const now = JST('2026-12-08T12:00:00');

  it('shows a calendar date in Japan time before the page knows the current time', () => {
    // 23:30 UTC on the 7th is the 8th in Japan
    expect(formatCommentTime('2026-12-07T23:30:00Z', null)).toBe('12月8日');
    expect(formatCommentTime('2025-12-07T23:30:00Z', null)).toBe('12月8日');
  });

  it('counts minutes, hours, days and weeks', () => {
    expect(formatCommentTime(new Date(now - 30_000).toISOString(), now)).toBe('たった今');
    expect(formatCommentTime(new Date(now - 5 * 60_000).toISOString(), now)).toBe('5分前');
    expect(formatCommentTime(new Date(now - 3 * 3_600_000).toISOString(), now)).toBe('3時間前');
    expect(formatCommentTime(new Date(now - 30 * 3_600_000).toISOString(), now)).toBe('昨日');
    expect(formatCommentTime(new Date(now - 3 * 86_400_000).toISOString(), now)).toBe('3日前');
    expect(formatCommentTime(new Date(now - 8 * 86_400_000).toISOString(), now)).toBe('1週間前');
    expect(formatCommentTime(new Date(now - 27 * 86_400_000).toISOString(), now)).toBe('3週間前');
  });

  it('says yesterday only for the previous calendar day in Japan time', () => {
    // 47 hours before 12:00 on the 8th is 13:00 on the 6th: two days ago, not yesterday
    expect(formatCommentTime(new Date(now - 47 * 3_600_000).toISOString(), now)).toBe('2日前');
    // 25 hours before is 11:00 on the 7th
    expect(formatCommentTime(new Date(now - 25 * 3_600_000).toISOString(), now)).toBe('昨日');
    // 1:00 on the 9th, 26 hours after 23:00 on the 7th: two calendar days apart
    expect(formatCommentTime('2026-12-07T23:00:00+09:00', JST('2026-12-09T01:00:00'))).toBe(
      '2日前'
    );
    // 6 days and 14 hours that cross 7 calendar days count as a week, never "0週間前"
    expect(formatCommentTime('2026-12-01T22:00:00+09:00', JST('2026-12-08T12:00:00'))).toBe(
      '1週間前'
    );
  });

  it('switches to the date after four weeks, with the year when it differs', () => {
    expect(formatCommentTime('2026-10-01T03:00:00Z', now)).toBe('10月1日');
    expect(formatCommentTime('2025-10-01T03:00:00Z', now)).toBe('2025年10月1日');
  });

  it('treats a time slightly ahead of the clock as just now', () => {
    expect(formatCommentTime(new Date(now + 60_000).toISOString(), now)).toBe('たった今');
  });
});

function comment(id: number): EventComment {
  return {
    id,
    state: 'visible',
    body: `本文 ${id}`,
    createdAt: '2026-12-08T00:00:00Z',
    edited: false,
    likeCount: 0,
    replyCount: 0,
    author: null,
    replies: [],
  };
}

describe('mergeCommentPages', () => {
  it('adds the next page after the current one', () => {
    expect(mergeCommentPages([comment(3), comment(2)], [comment(1)]).map(c => c.id)).toEqual([
      3, 2, 1,
    ]);
  });

  it('drops comments already shown (pages shift when someone posts in between)', () => {
    expect(
      mergeCommentPages([comment(3), comment(2)], [comment(2), comment(1)]).map(c => c.id)
    ).toEqual([3, 2, 1]);
  });
});

describe('remainingComments', () => {
  it('is the total minus the rows read from the server', () => {
    expect(remainingComments(12, 10)).toBe(2);
  });

  it('never goes below zero', () => {
    expect(remainingComments(10, 12)).toBe(0);
  });
});
