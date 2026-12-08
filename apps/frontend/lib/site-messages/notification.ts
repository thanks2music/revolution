import type { SlackMessage } from '@revolution/slack/post-message';
import { escapeAndTruncate } from '@revolution/slack/text';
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
 * - 送り手が書いた値は、エスケープしてから entity を割らずに切り詰める (`<!channel>` などを効かせない)
 */

/** 1 項目 (メールアドレス・URL・ブラウザの種類) の長さの上限 (字) */
const FIELD_MAX_CHARS = 300;
/** 本文の section の上限 (字)。Slack の 3,000 字から、メンションを足す余白を引いた長さ */
const BODY_MAX_CHARS = 2900;

export type SiteMessageNotification =
  | { kind: 'contact'; message: ContactMessage; member: boolean }
  | { kind: 'feedback'; message: FeedbackMessage; member: boolean; userAgent: string | null };

export function buildSiteMessageNotification(notification: SiteMessageNotification): {
  destination: SlackDestination;
  message: SlackMessage;
} {
  const { destination, headline, fields } = describe(notification);
  const meta = fields
    .filter((field): field is [string, string] => Boolean(field[1]))
    .map(([label, value]) => `${label}: ${escapeAndTruncate(oneLine(value), FIELD_MAX_CHARS)}`);

  return {
    destination,
    message: {
      text: headline,
      blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: [`*${headline}*`, ...meta].join('\n') } },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: escapeAndTruncate(notification.message.body, BODY_MAX_CHARS),
          },
        },
      ],
    },
  };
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
