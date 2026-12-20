/**
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { SupabaseClient } from '@supabase/supabase-js';
import type postgres from 'postgres';

import {
  getCommentReport,
  handleCommentReports,
  listCommentReportQueue,
} from '@revolution/reviews/comment-reports';
import { localSql } from '@/test-support/local-supabase';
import {
  anonClient,
  createTestDataScope,
  signInAsMember,
  type TestDataScope,
  type TestMember,
} from '@/test-support/test-data';

/**
 * 企画のコメントの通報を、管理アプリで BOSS が処理する (migration 0038)。通報は公開サイトと同じく service role で
 * submit_event_comment_report を呼び、一覧・取得・処理は admin の会員のログインで呼ぶ。
 * 表は関数からしか読めないので、中身の確認と時刻の書き換えはローカルの DB に直接つないで行う
 */
describe('企画のコメントの通報 (管理アプリ)', () => {
  let data: TestDataScope;
  let sql: postgres.Sql;
  let boss: TestMember;
  let bossDb: SupabaseClient;
  let eventIds: number[];

  beforeAll(() => {
    sql = localSql();
  });
  afterAll(async () => {
    await sql.end();
  });
  beforeEach(async () => {
    data = createTestDataScope();
    eventIds = [];
    boss = await data.createMember({ admin: true });
    bossDb = await signInAsMember(boss);
  });
  afterEach(async () => {
    if (eventIds.length > 0) {
      await sql`DELETE FROM public.event_comments WHERE event_id = ANY(${eventIds}) AND parent_id IS NOT NULL`;
      await sql`DELETE FROM public.event_comments WHERE event_id = ANY(${eventIds})`;
    }
    await data.cleanup();
  });

  async function event(name?: string) {
    const created = await data.createEvent(name ? { name } : {});
    eventIds.push(created.id);
    return created;
  }

  async function comment(member: TestMember, eventId: number, body: string, parentId?: number) {
    const { data: rows, error } = await data.admin.rpc('create_event_comment', {
      p_profile_id: member.userId,
      p_event_id: eventId,
      p_parent_id: parentId ?? null,
      p_body: body,
    });
    if (error) throw error;
    const row = (rows as Array<{ result: string; comment_id: number }>)[0];
    expect(row.result).toBe('created');
    // 続けて書けるよう、間隔の 30 秒より前へずらす
    await sql`UPDATE public.event_comments SET created_at = created_at - interval '1 minute' WHERE id = ${row.comment_id}`;
    return row.comment_id;
  }

  async function report(commentId: number, reporter: TestMember | null, reason = 'spam') {
    const { data: rows, error } = await data.admin.rpc('submit_event_comment_report', {
      p_comment_id: commentId,
      p_reason_code: reason,
      p_reporter_profile_id: reporter?.userId ?? null,
      p_reporter_device_id: reporter ? null : crypto.randomUUID(),
    });
    if (error) throw error;
    return (rows as Array<{ result: string; auto_hidden: boolean }>)[0];
  }

  async function edit(member: TestMember, commentId: number, body: string) {
    const { data: rows, error } = await data.admin.rpc('edit_event_comment', {
      p_profile_id: member.userId,
      p_comment_id: commentId,
      p_body: body,
    });
    if (error) throw error;
    expect((rows as Array<{ result: string }>)[0].result).toBe('updated');
  }

  async function state(commentId: number) {
    const [row] = await sql<{ hidden_at: Date | null; hidden_reason: string | null }[]>`
      SELECT hidden_at, hidden_reason FROM public.event_comments WHERE id = ${commentId}`;
    return row;
  }

  async function openReportCount(commentId: number) {
    const [row] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM public.event_comment_reports WHERE comment_id = ${commentId} AND status = 'open'`;
    return row.n;
  }

  /** 会員 3 人で通報して、自動で非表示にする */
  /** 画面で見た最後の通報 (管理画面と同じく、未処理の通報のいちばん新しい id) */
  function lastReportId(report: { openReports: { id: number }[] }) {
    return Math.max(...report.openReports.map(r => r.id));
  }

  async function autoHide(commentId: number, reason = 'abuse') {
    const reporters = await Promise.all([1, 2, 3].map(() => data.createMember()));
    for (const reporter of reporters) await report(commentId, reporter, reason);
    expect((await state(commentId)).hidden_reason).toBe('auto');
  }

  it('一覧に、未処理の通報がある消されていないコメントを、最初の通報の古い順に出す', async () => {
    const { id: eventId } = await event('通報のテストの企画');
    const author = await data.createMember();
    const reporter = await data.createMember();
    const first = await comment(author, eventId, 'グッズ交換しませんか');
    const second = await comment(author, eventId, 'ほかのコメント');
    const deleted = await comment(author, eventId, '消すコメント');
    const reply = await comment(author, eventId, '返信', first);
    await report(first, reporter, 'resale');
    await report(first, null, 'spam');
    await report(second, reporter, 'abuse');
    await report(deleted, reporter, 'spam');
    await report(reply, reporter, 'spam');
    await sql`UPDATE public.event_comment_reports SET created_at = created_at - interval '1 hour' WHERE comment_id = ${first}`;
    await sql`UPDATE public.event_comments SET deleted_at = now() WHERE id = ${deleted}`;

    const queue = await listCommentReportQueue(bossDb);
    expect(queue.kind).toBe('ok');
    if (queue.kind !== 'ok') return;
    const mine = queue.items.filter(item =>
      [first, second, deleted, reply].includes(item.commentId)
    );
    expect(mine.map(item => item.commentId)).toEqual([first, second, reply]);
    expect(mine[0]).toMatchObject({
      eventName: '通報のテストの企画',
      isReply: false,
      hiddenReason: null,
      reportCount: 2,
    });
    expect(mine[0].reasons.map(reason => reason.code).sort()).toEqual(['resale', 'spam']);
    expect(mine[2].isReply).toBe(true);
  });

  it('1 件を取ると、通報の時の本文と今の本文を分けて返す (通報の後に本人が直せる)', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const reporter = await data.createMember();
    const id = await comment(author, eventId, '通報された時の本文');
    await report(id, reporter, 'resale');
    await edit(author, id, '直した本文');

    const got = await getCommentReport(bossDb, id);
    expect(got.kind).toBe('ok');
    if (got.kind !== 'ok') return;
    expect(got.report.body).toBe('直した本文');
    expect(got.report.editedAt).not.toBeNull();
    expect(got.report.openReports).toHaveLength(1);
    expect(got.report.openReports[0]).toMatchObject({
      reasonCode: 'resale',
      bodyAtReport: '通報された時の本文',
    });
    expect(got.report.eventPath).toMatch(new RegExp(`/${eventId}$`));
  });

  it('退会した会員のコメントも、書いた人の名前を null にして一覧と 1 件に出す', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const id = await comment(author, eventId, '退会する人のコメント');
    await report(id, await data.createMember());
    await sql`UPDATE public.profiles SET withdrawn_at = now() WHERE id = ${author.userId}`;

    const queue = await listCommentReportQueue(bossDb);
    expect(queue.kind).toBe('ok');
    if (queue.kind !== 'ok') return;
    expect(queue.items.find(item => item.commentId === id)).toMatchObject({ authorName: null });

    const got = await getCommentReport(bossDb, id);
    expect(got.kind).toBe('ok');
    if (got.kind !== 'ok') return;
    expect(got.report.authorName).toBeNull();
  });

  it('公開中のコメントを非表示にすると、BOSS の非表示になり、見た通報だけが閉じる', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const id = await comment(author, eventId, '本文');
    await report(id, await data.createMember());
    const got = await getCommentReport(bossDb, id);
    if (got.kind !== 'ok') throw new Error(got.kind);
    // 見た後に届いた通報は残る
    await report(id, await data.createMember());

    const outcome = await handleCommentReports(bossDb, {
      commentId: id,
      lastReportId: lastReportId(got.report),
      outcome: 'hide',
      seenEditedAt: got.report.editedAt,
    });
    expect(outcome).toEqual({ kind: 'applied', action: 'comment_hidden' });
    expect((await state(id)).hidden_reason).toBe('boss');
    expect(await openReportCount(id)).toBe(1);
    // 残った通報は一覧に「BOSS が非表示にした物」として出る (自動の非表示と分ける)
    const queue = await listCommentReportQueue(bossDb);
    if (queue.kind !== 'ok') throw new Error(queue.kind);
    expect(queue.items.find(item => item.commentId === id)).toMatchObject({
      hiddenReason: 'boss',
      reportCount: 1,
    });
  });

  it('未ログインの通報が何百件付いても、見た通報をまとめて閉じられる', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const id = await comment(author, eventId, '本文');
    // 端末の cookie を替えれば、未ログインの通報は何件でも付く
    await sql`
      INSERT INTO public.event_comment_reports (comment_id, reason_code, reporter_device_id, body_at_report)
      SELECT ${id}, 'spam', gen_random_uuid(), '本文' FROM generate_series(1, 600)`;
    const got = await getCommentReport(bossDb, id);
    if (got.kind !== 'ok') throw new Error(got.kind);
    expect(got.report.openReports).toHaveLength(600);

    const outcome = await handleCommentReports(bossDb, {
      commentId: id,
      lastReportId: lastReportId(got.report),
      outcome: 'hide',
      seenEditedAt: null,
    });
    expect(outcome).toEqual({ kind: 'applied', action: 'comment_hidden' });
    expect(await openReportCount(id)).toBe(0);
  });

  it('問題なしにすると、公開のまま通報だけが閉じる', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const id = await comment(author, eventId, '本文');
    await report(id, await data.createMember());
    const got = await getCommentReport(bossDb, id);
    if (got.kind !== 'ok') throw new Error(got.kind);

    const outcome = await handleCommentReports(bossDb, {
      commentId: id,
      lastReportId: lastReportId(got.report),
      outcome: 'dismiss',
      seenEditedAt: null,
    });
    expect(outcome).toEqual({ kind: 'applied', action: 'comment_dismissed' });
    expect((await state(id)).hidden_at).toBeNull();
    expect(await openReportCount(id)).toBe(0);
  });

  it('自動で非表示になったコメントを公開に戻し、また会員 3 人に通報されると、もう一度自動で非表示になる', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const id = await comment(author, eventId, '本文');
    await autoHide(id);
    const got = await getCommentReport(bossDb, id);
    if (got.kind !== 'ok') throw new Error(got.kind);
    expect(got.report).toMatchObject({ hidden: true, hiddenReason: 'auto' });
    const queue = await listCommentReportQueue(bossDb);
    if (queue.kind !== 'ok') throw new Error(queue.kind);
    expect(queue.items.find(item => item.commentId === id)?.hiddenReason).toBe('auto');

    const outcome = await handleCommentReports(bossDb, {
      commentId: id,
      lastReportId: lastReportId(got.report),
      outcome: 'restore',
      seenEditedAt: null,
    });
    expect(outcome).toEqual({ kind: 'applied', action: 'comment_restored' });
    expect(await state(id)).toEqual({ hidden_at: null, hidden_reason: null });

    // 閉じた通報は数えない。新しい 3 人がそろうと、また自動で非表示
    const [a, b] = await Promise.all([data.createMember(), data.createMember()]);
    expect((await report(id, a)).auto_hidden).toBe(false);
    expect((await report(id, b)).auto_hidden).toBe(false);
    expect((await report(id, await data.createMember())).auto_hidden).toBe(true);
  });

  it('非表示のままにすると、理由が BOSS に変わる', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const id = await comment(author, eventId, '本文');
    await autoHide(id);
    const got = await getCommentReport(bossDb, id);
    if (got.kind !== 'ok') throw new Error(got.kind);

    const outcome = await handleCommentReports(bossDb, {
      commentId: id,
      lastReportId: lastReportId(got.report),
      outcome: 'keep_hidden',
      seenEditedAt: null,
    });
    expect(outcome).toEqual({ kind: 'applied', action: 'comment_kept_hidden' });
    const after = await state(id);
    expect(after.hidden_reason).toBe('boss');
    expect(after.hidden_at).not.toBeNull();
  });

  it('見た後に状態が変わっていたら、何も書かずに superseded を返す', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const id = await comment(author, eventId, '本文');
    await report(id, await data.createMember());
    const got = await getCommentReport(bossDb, id);
    if (got.kind !== 'ok') throw new Error(got.kind);
    const last = lastReportId(got.report);

    // 見た後に本人が直した
    await edit(author, id, '直した');
    expect(
      await handleCommentReports(bossDb, {
        commentId: id,
        lastReportId: last,
        outcome: 'hide',
        seenEditedAt: null,
      })
    ).toEqual({ kind: 'superseded' });

    // 公開中のコメントに、非表示の物の処理を送った
    const edited = await getCommentReport(bossDb, id);
    if (edited.kind !== 'ok') throw new Error(edited.kind);
    expect(
      await handleCommentReports(bossDb, {
        commentId: id,
        lastReportId: last,
        outcome: 'restore',
        seenEditedAt: edited.report.editedAt,
      })
    ).toEqual({ kind: 'superseded' });

    // 本人が消した
    await sql`UPDATE public.event_comments SET deleted_at = now() WHERE id = ${id}`;
    expect(
      await handleCommentReports(bossDb, {
        commentId: id,
        lastReportId: last,
        outcome: 'dismiss',
        seenEditedAt: edited.report.editedAt,
      })
    ).toEqual({ kind: 'superseded' });
    expect(await openReportCount(id)).toBe(1);
    expect((await state(id)).hidden_at).toBeNull();
  });

  it('admin でない会員と未ログインには、一覧・取得・処理をさせない', async () => {
    const { id: eventId } = await event();
    const author = await data.createMember();
    const id = await comment(author, eventId, '本文');
    await report(id, await data.createMember());
    const [reportId] = (
      await sql<{ id: number }[]>`
      SELECT id FROM public.event_comment_reports WHERE comment_id = ${id}`
    ).map(row => row.id);

    // 一般の会員は、関数の中の admin の確かめで止まる
    const memberDb = await signInAsMember(author);
    expect(await listCommentReportQueue(memberDb)).toEqual({ kind: 'forbidden' });
    expect(await getCommentReport(memberDb, id)).toEqual({ kind: 'forbidden' });
    expect(
      await handleCommentReports(memberDb, {
        commentId: id,
        lastReportId: reportId,
        outcome: 'hide',
        seenEditedAt: null,
      })
    ).toEqual({ kind: 'forbidden' });

    // anon と service role には、実行の権限が無い
    for (const db of [anonClient(), data.admin]) {
      const { error } = await db.rpc('admin_handle_event_comment_reports', {
        p_comment_id: id,
        p_last_report_id: reportId,
        p_outcome: 'hide',
        p_seen_edited_at: null,
      });
      expect(error).not.toBeNull();
    }
    expect((await state(id)).hidden_at).toBeNull();
    expect(await openReportCount(id)).toBe(1);
  });
});
