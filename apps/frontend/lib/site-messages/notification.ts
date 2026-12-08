import type { SlackMessage } from '@revolution/slack/post-message';
import { escapeSlackText } from '@revolution/slack/text';
import type { SlackDestination } from '@revolution/reviews/notify-slack';
import {
  CONTACT_CATEGORIES,
  FEEDBACK_CATEGORIES,
  type ContactMessage,
  type FeedbackMessage,
} from '@revolution/schemas/site-message';

/**
 * お問い合わせ・ご要望を Slack で知らせる文 (Layer 1、one-more-time #288)。
 *
 * - お問い合わせは返事が要るので要対応 (メンション付き)、ご要望・不具合の報告はお知らせ
 * - 管理画面の一覧は作らないので、本文はすべて載せる (読む場所が Slack だけのため)
 * - 送り手が書いた値はエスケープする (`<!channel>` などを効かせない)。切り詰めず、section の上限を超える分は次の section に分ける
 */

/** 1 つの section に入れる長さ (字)。Slack の 3,000 字から、メンションを足す余白を引いた長さ */
const SECTION_MAX_CHARS = 2900;

export type SiteMessageNotification =
  | { kind: 'contact'; message: ContactMessage; member: boolean }
  | { kind: 'feedback'; message: FeedbackMessage; member: boolean; userAgent: string | null };

export function buildSiteMessageNotification(notification: SiteMessageNotification): {
  destination: SlackDestination;
  message: SlackMessage;
} {
  const { destination, headline, fields } = describe(notification);
  // 値は入力の検査で長さが決まっている (本文 2,000 字・URL 2,000 字など)。切り詰めずにすべて載せ、section の上限を
  // 超える分は次の section に分ける (Slack が読む場所のすべてなので、途中で切らない)
  const meta = fields
    .filter((field): field is [string, string] => Boolean(field[1]))
    .map(([label, value]) => `${label}: ${escapeSlackText(oneLine(value))}`);
  const text = [`*${headline}*`, ...meta, '', escapeSlackText(notification.message.body)].join(
    '\n'
  );

  return {
    destination,
    message: {
      text: headline,
      blocks: chunk(text, SECTION_MAX_CHARS).map(part => ({
        type: 'section',
        text: { type: 'mrkdwn', text: part },
      })),
    },
  };
}

/**
 * max 字以下に分ける。コードポイントで数え、`&amp;` などの entity の途中では切らない。
 * 区切りの近くに改行があれば、そこで切る
 */
export function chunk(text: string, max: number): string[] {
  const chars = Array.from(text);
  const parts: string[] = [];
  let start = 0;
  while (chars.length - start > max) {
    let end = start + max;
    const window = chars.slice(start, end).join('');
    const amp = window.lastIndexOf('&');
    if (amp !== -1 && !window.slice(amp).includes(';') && window.length - amp < 5) {
      end = start + Array.from(window.slice(0, amp)).length;
    }
    const newline = chars.slice(start, end).lastIndexOf('\n');
    if (newline > 0 && newline > max - 200) end = start + newline + 1;
    // entity は 5 字までなので、上限がそれより小さくても 1 字は進める (止まらないように)
    if (end <= start) end = start + 1;
    parts.push(chars.slice(start, end).join(''));
    start = end;
  }
  parts.push(chars.slice(start).join(''));
  return parts.filter(part => part.trim() !== '');
}

function describe(notification: SiteMessageNotification): {
  destination: SlackDestination;
  headline: string;
  fields: [string, string | null | undefined][];
} {
  const sender = notification.member ? '会員' : 'ログインなし';
  if (notification.kind === 'contact') {
    const { message } = notification;
    return {
      destination: 'attention',
      headline: `お問い合わせが届きました (${CONTACT_CATEGORIES[message.category]})`,
      fields: [
        ['返信先', message.email],
        ['該当するページ', message.pageUrl],
        ['送り手', sender],
      ],
    };
  }
  const { message } = notification;
  return {
    destination: 'notice',
    headline: `ご要望・不具合の報告が届きました (${FEEDBACK_CATEGORIES[message.category]})`,
    fields: [
      [message.category === 'event_request' ? '公式サイト' : '起きたページ', message.url],
      ['ブラウザと端末', notification.userAgent],
      ['メールアドレス', message.email],
      ['送り手', sender],
    ],
  };
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
