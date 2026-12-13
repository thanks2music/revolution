import { describe, expect, it } from '@jest/globals';

import {
  EVENT_COMMENT_MAX_CHARS,
  EventCommentBodySchema,
  countEventCommentChars,
  normalizeEventCommentBody,
} from '@revolution/schemas/event-comment';

/** 企画のコメントの本文 (Layer 1)。DB の関数 (0037) と同じ数え方・同じ上限で断る */
describe('企画のコメントの本文', () => {
  it('前後の空白 (半角・全角・改行) を落とし、中の改行は残す', () => {
    expect(normalizeEventCommentBody(' 　たのしみ\nまた行く\n\n ')).toBe('たのしみ\nまた行く');
  });

  it('NUL 文字は除く (Postgres の text に入らないため)', () => {
    expect(normalizeEventCommentBody('a\u0000b\u0000')).toBe('ab');
    expect(EventCommentBodySchema.safeParse('\u0000 ').success).toBe(false);
  });

  it('長い空白をはさんだ入力も、長さに比例した時間で整える', () => {
    const body = 'a' + ' '.repeat(200_000) + 'b';
    const started = performance.now();
    expect(normalizeEventCommentBody(body)).toBe(body);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it('字数はコードポイントで数える (絵文字も 1 字。DB の char_length と同じ)', () => {
    expect(countEventCommentChars('😀あa')).toBe(3);
    expect('😀'.length).toBe(2);
  });

  it(`${EVENT_COMMENT_MAX_CHARS} 字までを受け、空と超えた物を断る`, () => {
    expect(EventCommentBodySchema.parse(' ' + '😀'.repeat(EVENT_COMMENT_MAX_CHARS) + ' ')).toBe(
      '😀'.repeat(EVENT_COMMENT_MAX_CHARS)
    );
    expect(
      EventCommentBodySchema.safeParse('あ'.repeat(EVENT_COMMENT_MAX_CHARS + 1)).error?.issues[0]
        .message
    ).toBe('300字以内にしてください');
    expect(EventCommentBodySchema.safeParse('　 \n').error?.issues[0].message).toBe(
      'コメントを入力してください'
    );
  });
});
