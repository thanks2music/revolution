import { describe, expect, it } from '@jest/globals';

import {
  ContactMessageSchema,
  FeedbackMessageSchema,
  SITE_MESSAGE_BODY_MAX_CHARS,
  SITE_MESSAGE_ERRORS,
  fieldErrorsOf,
} from '@revolution/schemas/site-message';

/** お問い合わせとご要望・不具合の報告の入力の契約 (one-more-time #288) */
describe('お問い合わせの入力', () => {
  const valid = { category: 'review', email: ' taro@example.com ', url: '', body: ' 本文 ' };

  it('前後の空白を落とし、空の URL は無しにする', () => {
    expect(ContactMessageSchema.parse(valid)).toEqual({
      category: 'review',
      email: 'taro@example.com',
      url: undefined,
      body: '本文',
    });
  });

  it('種別・メールアドレス・内容が無ければ、欄ごとの文を返す', () => {
    const result = ContactMessageSchema.safeParse({ category: '', email: 'x', body: '  ' });
    expect(result.success).toBe(false);
    expect(fieldErrorsOf(result.error!)).toEqual({
      category: SITE_MESSAGE_ERRORS.category,
      email: SITE_MESSAGE_ERRORS.email,
      body: SITE_MESSAGE_ERRORS.body,
    });
  });

  it('URL は http(s) だけを受ける', () => {
    for (const url of [
      'javascript:alert(1)',
      'ftp://example.com/a',
      'example.com',
      'https:example.com',
    ]) {
      const result = ContactMessageSchema.safeParse({ ...valid, url });
      expect(fieldErrorsOf(result.error!)).toEqual({ url: SITE_MESSAGE_ERRORS.url });
    }
    expect(ContactMessageSchema.parse({ ...valid, url: 'http://example.com/a' }).url).toBe(
      'http://example.com/a'
    );
  });

  it('本文は 2,000 字まで (絵文字も 1 字と数える)', () => {
    expect(
      ContactMessageSchema.safeParse({ ...valid, body: '😀'.repeat(SITE_MESSAGE_BODY_MAX_CHARS) })
        .success
    ).toBe(true);
    const result = ContactMessageSchema.safeParse({
      ...valid,
      body: 'あ'.repeat(SITE_MESSAGE_BODY_MAX_CHARS + 1),
    });
    expect(fieldErrorsOf(result.error!)).toEqual({ body: SITE_MESSAGE_ERRORS.bodyTooLong });
  });
});

describe('本文の改行', () => {
  it('CRLF の改行を 1 字と数え、LF にそろえて残す (入力欄の maxLength と同じ数え方)', () => {
    const lines = Array.from({ length: 20 }, () => 'あ'.repeat(99)).join('\r\n');
    expect(Array.from(lines.replace(/\r\n/g, '\n')).length).toBe(1999);
    const result = ContactMessageSchema.safeParse({
      category: 'other',
      email: 'a@example.com',
      body: lines,
    });
    expect(result.success).toBe(true);
    expect(result.data!.body).not.toContain('\r');
  });
});

describe('ご要望・不具合の報告の入力', () => {
  it('開催の追加の依頼は公式サイトの URL が要る', () => {
    const result = FeedbackMessageSchema.safeParse({
      category: 'event_request',
      url: '',
      body: '本文',
    });
    expect(fieldErrorsOf(result.error!)).toEqual({ url: SITE_MESSAGE_ERRORS.officialUrl });
  });

  it('公式サイトの URL が要ることは、ほかの欄の誤りと一緒に返す', () => {
    const result = FeedbackMessageSchema.safeParse({
      category: 'event_request',
      url: '',
      body: '',
    });
    expect(fieldErrorsOf(result.error!)).toEqual({
      url: SITE_MESSAGE_ERRORS.officialUrl,
      body: SITE_MESSAGE_ERRORS.body,
    });
  });

  it('不具合の報告の URL とメールアドレスは任意', () => {
    expect(
      FeedbackMessageSchema.parse({ category: 'bug', url: '', body: '本文', email: '' })
    ).toEqual({
      category: 'bug',
      url: undefined,
      body: '本文',
      email: undefined,
    });
  });

  it('URL の欄が無い種別では、送られてきた URL を捨てる (切り替える前に書いた値)', () => {
    expect(
      FeedbackMessageSchema.parse({ category: 'feature', url: 'https://example.com', body: '本文' })
        .url
    ).toBeUndefined();
  });

  it('メールアドレスを書いたなら形を確かめる', () => {
    const result = FeedbackMessageSchema.safeParse({
      category: 'feature',
      body: '本文',
      email: 'nope',
    });
    expect(fieldErrorsOf(result.error!)).toEqual({ email: SITE_MESSAGE_ERRORS.email });
  });
});
