/**
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { createHash, randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';
import type postgres from 'postgres';

import { localSql } from '@/test-support/local-supabase';
import {
  anonClient,
  createTestDataScope,
  signInAsMember,
  type TestDataScope,
} from '@/test-support/test-data';

/**
 * お問い合わせとご要望・不具合の報告 (one-more-time #288、migration 0037)。本物の Postgres に対して、公開サイトの
 * サーバーと同じく service role で submit_site_message を呼ぶ。
 *
 * 表は関数からしか読み書きできない (service role にも渡していない) ので、中身はローカルの DB に直接つないで確かめる
 */
describe('お問い合わせとご要望の受け付け', () => {
  let data: TestDataScope;
  let sql: postgres.Sql;
  const hashes: string[] = [];

  beforeAll(() => {
    sql = localSql();
  });
  afterAll(async () => {
    await sql.end();
  });
  beforeEach(() => {
    data = createTestDataScope();
  });
  afterEach(async () => {
    await sql`delete from public.site_messages where ip_hash = any(${hashes})`;
    hashes.length = 0;
    await data.cleanup();
  });

  /** テストごとに別の送り手 (回数の制限が他のテストと混ざらないように) */
  function newSender(): string {
    const hash = createHash('sha256').update(randomUUID()).digest('hex');
    hashes.push(hash);
    return hash;
  }

  type Message = {
    kind: 'contact' | 'feedback';
    category: string;
    email?: string | null;
    url?: string | null;
    body?: string;
    profileId?: string | null;
    userAgent?: string | null;
  };

  function submit(ipHash: string, message: Message, db: SupabaseClient = data.admin) {
    return db.rpc('submit_site_message', {
      p_kind: message.kind,
      p_category: message.category,
      p_email: message.email ?? null,
      p_url: message.url ?? null,
      p_body: message.body ?? '本文',
      p_profile_id: message.profileId ?? null,
      p_user_agent: message.userAgent ?? null,
      p_ip_hash: ipHash,
    });
  }

  const contact: Message = { kind: 'contact', category: 'review', email: 'taro@example.com' };

  async function rows(ipHash: string) {
    return sql<{ kind: string; category: string; email: string | null; url: string | null }[]>`
      select kind, category, email, url from public.site_messages where ip_hash = ${ipHash} order by id`;
  }

  it('お問い合わせとご要望を受け付けて残す', async () => {
    const sender = newSender();
    expect(await submit(sender, contact)).toMatchObject({ data: 'accepted', error: null });
    expect(
      await submit(sender, {
        kind: 'feedback',
        category: 'event_request',
        url: 'https://example.com/cafe',
      })
    ).toMatchObject({ data: 'accepted', error: null });

    expect(await rows(sender)).toEqual([
      { kind: 'contact', category: 'review', email: 'taro@example.com', url: null },
      { kind: 'feedback', category: 'event_request', email: null, url: 'https://example.com/cafe' },
    ]);
  });

  it('同じ送り手は 1 時間に 5 件まで。ほかの送り手は数えない', async () => {
    const sender = newSender();
    for (let i = 0; i < 5; i += 1) {
      expect(await submit(sender, contact)).toMatchObject({ data: 'accepted' });
    }
    expect(await submit(sender, contact)).toMatchObject({ data: 'rate_limited', error: null });
    expect(await rows(sender)).toHaveLength(5);

    expect(await submit(newSender(), contact)).toMatchObject({ data: 'accepted' });
  });

  it('回数はフォームごとに数える (ご要望を送り切っても、お問い合わせは送れる)', async () => {
    const sender = newSender();
    const feedback: Message = { kind: 'feedback', category: 'feature', email: null };
    for (let i = 0; i < 5; i += 1) await submit(sender, feedback);
    expect(await submit(sender, feedback)).toMatchObject({ data: 'rate_limited' });
    expect(await submit(sender, contact)).toMatchObject({ data: 'accepted' });
  });

  it('同じ送り手の送信が重なっても、5 件を超えて残さない', async () => {
    const sender = newSender();
    const results = await Promise.all(Array.from({ length: 8 }, () => submit(sender, contact)));
    expect(results.filter(result => result.data === 'accepted')).toHaveLength(5);
    expect(results.filter(result => result.data === 'rate_limited')).toHaveLength(3);
    expect(await rows(sender)).toHaveLength(5);
  });

  it('URL のスキームは大文字でも受ける (フォームの検査と同じ)', async () => {
    const sender = newSender();
    expect(await submit(sender, { ...contact, url: 'HTTPS://example.com/a' })).toMatchObject({
      data: 'accepted',
      error: null,
    });
  });

  it('1 時間より前の送信は数えない', async () => {
    const sender = newSender();
    for (let i = 0; i < 5; i += 1) await submit(sender, contact);
    await sql`update public.site_messages set created_at = now() - interval '61 minutes' where ip_hash = ${sender}`;

    expect(await submit(sender, contact)).toMatchObject({ data: 'accepted' });
  });

  it('決まりに合わない値は表の CHECK が断る', async () => {
    const sender = newSender();
    // お問い合わせはメールアドレスが要る
    expect((await submit(sender, { ...contact, email: null })).error).not.toBeNull();
    // 開催の追加の依頼は公式サイトの URL が要る
    expect(
      (await submit(sender, { kind: 'feedback', category: 'event_request' })).error
    ).not.toBeNull();
    // 種別はフォームごとの一覧の中だけ
    expect((await submit(sender, { ...contact, category: 'bug' })).error).not.toBeNull();
    // URL は http(s) だけ
    expect((await submit(sender, { ...contact, url: 'javascript:alert(1)' })).error).not.toBeNull();
    // ブラウザと端末の種類は不具合の報告にだけ添える
    expect((await submit(sender, { ...contact, userAgent: 'Mozilla/5.0' })).error).not.toBeNull();
    // 本文は 2,000 字まで
    expect((await submit(sender, { ...contact, body: 'あ'.repeat(2001) })).error).not.toBeNull();

    expect(await rows(sender)).toEqual([]);
  });

  it('IP アドレスそのもの (ハッシュの形でない値) は入らない', async () => {
    const { error } = await submit('203.0.113.1', contact);
    expect(error).not.toBeNull();
  });

  it('退会した会員の送信も残す (会員の列だけ null になる)', async () => {
    const member = await data.createMember();
    const [profile] = await sql<{ id: string }[]>`
      select id from public.profiles where auth_user_id = ${member.userId}`;
    const sender = newSender();
    expect(await submit(sender, { ...contact, profileId: profile.id })).toMatchObject({
      data: 'accepted',
    });

    await sql`delete from public.profiles where id = ${profile.id}`;
    const [row] = await sql<{ profile_id: string | null }[]>`
      select profile_id from public.site_messages where ip_hash = ${sender}`;
    expect(row).toEqual({ profile_id: null });
  });

  it('anon と会員は関数を呼べず、表も読めない (書き込みはサーバーの service role だけ)', async () => {
    const member = await data.createMember();
    for (const db of [anonClient(), await signInAsMember(member)]) {
      const { error } = await submit(newSender(), contact, db);
      expect(error).not.toBeNull();

      const read = await db.from('site_messages').select('id').limit(1);
      expect(read.error).not.toBeNull();
    }
  });
});
