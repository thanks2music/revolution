'use server';

/**
 * お問い合わせ (/contact) とご要望・不具合の報告 (/feedback) を受け付ける (one-more-time #288)。
 *
 * - ログインしていなくても送れる。ログイン中は会員の profiles.id を添える
 * - 守りは 3 段: 隠し欄 (人には見えない欄に値があれば、受け付けたふりをして捨てる) → Cloudflare Turnstile の
 *   トークンをサーバーで確かめる → 同じ送り手 (IP アドレスの HMAC) から 1 時間に 5 件まで (DB の関数が数える)
 * - 書き込みはこのサーバーだけ。service role で `submit_site_message` を呼ぶ (anon には表も関数も渡さない)
 * - 受け付けたら Slack で知らせる (お問い合わせは要対応、ご要望はお知らせ)。応答を遅らせないよう after() で送る
 *
 * throw せず型付きの結果を返す。入力の誤り・Turnstile の失敗・回数の制限は利用者の操作なので Sentry に送らない。
 */

import * as Sentry from '@sentry/nextjs';
import { headers } from 'next/headers';
import { after } from 'next/server';
import type { z } from 'zod';

import { getCurrentMember } from '@/lib/auth/member';
import { HONEYPOT_FIELD, TURNSTILE_FIELD } from '@/lib/site-messages/fields';
import { buildSiteMessageNotification } from '@/lib/site-messages/notification';
import { clientIpOf, hashSender } from '@/lib/site-messages/sender';
import { verifyTurnstileToken } from '@/lib/site-messages/turnstile';
import { createAdminClient } from '@/lib/supabase/admin';
import { notifySlack } from '@revolution/reviews/notify-slack';
import {
  ContactMessageSchema,
  FeedbackMessageSchema,
  fieldErrorsOf,
  type ContactMessage,
  type FeedbackMessage,
} from '@revolution/schemas/site-message';

/** 不具合の報告に添えるブラウザと端末の種類の上限 (字)。DB の CHECK と揃える */
const USER_AGENT_MAX_CHARS = 500;

export type SiteMessageResult =
  { ok: true } | { ok: false; error: string; fieldErrors?: Record<string, string> };

const ERRORS = {
  invalid: '入力に誤りがあります。赤い欄を直してください。',
  turnstile: 'ロボットでないことの確認ができませんでした。もう一度お試しください。',
  rateLimited:
    '短い間に何度も送られたため、受け付けを止めています。1 時間ほどおいてからお試しください。',
  failed: '送信できませんでした。時間をおいてもう一度お試しください。',
} as const;

export async function submitContactMessage(formData: FormData): Promise<SiteMessageResult> {
  return submit('contact', ContactMessageSchema, formData);
}

export async function submitFeedbackMessage(formData: FormData): Promise<SiteMessageResult> {
  return submit('feedback', FeedbackMessageSchema, formData);
}

type Kind = 'contact' | 'feedback';

async function submit(
  kind: Kind,
  schema: z.ZodType<ContactMessage | FeedbackMessage>,
  formData: FormData
): Promise<SiteMessageResult> {
  // 機械の送信は、受け付けたふりをして捨てる (断ったと分かると、欄を変えて送り直されるため)
  if (stringOf(formData, HONEYPOT_FIELD)) return { ok: true };

  const parsed = schema.safeParse(
    Object.fromEntries([...formData.keys()].map(key => [key, stringOf(formData, key)]))
  );
  if (!parsed.success) {
    return { ok: false, error: ERRORS.invalid, fieldErrors: fieldErrorsOf(parsed.error) };
  }

  const requestHeaders = await headers();
  const ip = clientIpOf(requestHeaders);
  const turnstile = await verifyTurnstileToken(stringOf(formData, TURNSTILE_FIELD), ip);
  if (!turnstile.ok) {
    if (turnstile.reason !== 'missing_token' && turnstile.reason !== 'rejected') {
      Sentry.captureMessage('Turnstile verification unavailable', {
        level: 'error',
        fingerprint: ['turnstile-unavailable', turnstile.reason],
        tags: { action: kind, reason: turnstile.reason },
      });
      return { ok: false, error: ERRORS.failed };
    }
    return { ok: false, error: ERRORS.turnstile };
  }

  try {
    const db = createAdminClient();
    if (!db) throw new Error('SUPABASE_SECRET_KEY is not set');
    const hashKey = process.env.SITE_MESSAGE_IP_HASH_KEY;
    if (!hashKey) throw new Error('SITE_MESSAGE_IP_HASH_KEY is not set');

    const member = await getCurrentMember().catch(error => {
      // 会員の紐付けが無くても送信は受ける。どの会員か分からなくなったことは残す
      Sentry.captureMessage('Member lookup failed on a site message', {
        level: 'warning',
        fingerprint: ['site-message-member-lookup'],
        tags: { action: kind },
        extra: { error: error instanceof Error ? error.message : String(error) },
      });
      return null;
    });
    const profileId = member?.ok ? member.profileId : null;
    const message = parsed.data;
    const userAgent =
      kind === 'feedback' && message.category === 'bug'
        ? requestHeaders.get('user-agent')?.slice(0, USER_AGENT_MAX_CHARS) || null
        : null;

    const { data, error } = await db.rpc('submit_site_message', {
      p_kind: kind,
      p_category: message.category,
      p_email: message.email ?? null,
      p_url:
        (kind === 'contact'
          ? (message as ContactMessage).pageUrl
          : (message as FeedbackMessage).url) ?? null,
      p_body: message.body,
      p_profile_id: profileId,
      p_user_agent: userAgent,
      p_ip_hash: hashSender(ip, hashKey),
    });
    if (error) throw error;
    if (data === 'rate_limited') return { ok: false, error: ERRORS.rateLimited };

    after(() => {
      const { destination, message: slack } = buildSiteMessageNotification(
        kind === 'contact'
          ? { kind, message: message as ContactMessage, member: profileId !== null }
          : {
              kind: 'feedback',
              message: message as FeedbackMessage,
              member: profileId !== null,
              userAgent,
            }
      );
      return notifySlack(destination, slack).then(() => undefined);
    });
    return { ok: true };
  } catch (error) {
    Sentry.captureException(error, {
      tags: { action: kind === 'contact' ? 'submitContactMessage' : 'submitFeedbackMessage' },
    });
    return { ok: false, error: ERRORS.failed };
  }
}

function stringOf(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}
