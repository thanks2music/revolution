import { describe, expect, it } from '@jest/globals';

import { buildSiteMessageNotification, chunk } from '@/lib/site-messages/notification';

/** お問い合わせ・ご要望を Slack で知らせる文 (one-more-time #288) */
const textOf = (message: { blocks?: unknown[] }) =>
  (message.blocks as { text: { text: string } }[]).map(block => block.text.text).join('\n');

describe('buildSiteMessageNotification', () => {
  it('お問い合わせは要対応へ、種別・返信先・本文を載せる', () => {
    const { destination, message } = buildSiteMessageNotification({
      kind: 'contact',
      member: true,
      message: {
        category: 'privacy',
        email: 'taro@example.com',
        pageUrl: 'https://example.com/a',
        body: '消してください',
      },
    });
    expect(destination).toBe('attention');
    expect(message.text).toBe(
      'お問い合わせが届きました (個人情報について (開示・訂正・削除の請求))'
    );
    const text = textOf(message);
    expect(text).toContain('返信先: taro@example.com');
    expect(text).toContain('該当するページ: https://example.com/a');
    expect(text).toContain('送り手: 会員');
    expect(text).toContain('消してください');
  });

  it('ご要望はお知らせへ。無い項目は行ごと出さない', () => {
    const { destination, message } = buildSiteMessageNotification({
      kind: 'feedback',
      member: false,
      userAgent: null,
      message: { category: 'feature', body: '検索を速く' },
    });
    expect(destination).toBe('notice');
    const text = textOf(message);
    expect(text).not.toContain('メールアドレス');
    expect(text).not.toContain('起きたページ');
    expect(text).toContain('送り手: ログインなし');
  });

  it('不具合の報告にはブラウザと端末の種類を、開催の追加の依頼には公式サイトを載せる', () => {
    expect(
      textOf(
        buildSiteMessageNotification({
          kind: 'feedback',
          member: false,
          userAgent: 'Mozilla/5.0 (iPhone)',
          message: { category: 'bug', url: 'https://example.com/b', body: '崩れる' },
        }).message
      )
    ).toContain('ブラウザと端末: Mozilla/5.0 (iPhone)\n');
    expect(
      textOf(
        buildSiteMessageNotification({
          kind: 'feedback',
          member: false,
          userAgent: null,
          message: { category: 'event_request', url: 'https://example.com/cafe', body: '載せて' },
        }).message
      )
    ).toContain('公式サイト: https://example.com/cafe');
  });

  it('送り手が書いた値は Slack の記法として効かせない', () => {
    const text = textOf(
      buildSiteMessageNotification({
        kind: 'contact',
        member: false,
        message: {
          category: 'other',
          email: 'a@example.com',
          body: '<!channel> & <https://evil.example|click>',
        },
      }).message
    );
    expect(text).toContain('&lt;!channel&gt; &amp; &lt;https://evil.example|click&gt;');
    expect(text).not.toContain('<!channel>');
  });

  it('本文と URL は切り詰めず、長ければ section を分けて全部載せる', () => {
    const body = '&'.repeat(1500) + 'おわり';
    const url = `https://example.com/${'a'.repeat(1900)}`;
    const { message } = buildSiteMessageNotification({
      kind: 'feedback',
      member: false,
      userAgent: null,
      message: { category: 'event_request', url, body },
    });
    const blocks = message.blocks as { text: { text: string } }[];
    expect(blocks.length).toBeGreaterThan(1);
    for (const block of blocks)
      expect(Array.from(block.text.text).length).toBeLessThanOrEqual(2900);
    const joined = blocks.map(block => block.text.text).join('');
    expect(joined).toContain(url);
    expect(joined).toContain('&amp;'.repeat(1500) + 'おわり');
  });
});

describe('chunk', () => {
  it('上限以下に分け、entity の途中では切らない', () => {
    const parts = chunk('x' + '&amp;'.repeat(10), 8);
    expect(parts.join('')).toBe('x' + '&amp;'.repeat(10));
    for (const part of parts) {
      expect(Array.from(part).length).toBeLessThanOrEqual(8);
      expect(part).not.toMatch(/&[a-z]{0,3}$/);
    }
  });
});
