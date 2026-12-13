/**
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';

import type postgres from 'postgres';

import {
  fetchEventCommentCount,
  fetchEventComments,
  fetchEventCommentViewerState,
  fetchMyEventComments,
} from '@/lib/event/comments';
import { localSql } from '@/test-support/local-supabase';
import {
  anonClient,
  createTestDataScope,
  signInAsMember,
  type TestDataScope,
  type TestMember,
} from '@/test-support/test-data';
import {
  EVENT_COMMENT_AUTO_HIDE_REPORTERS,
  EVENT_COMMENT_DAILY_LIMIT,
  EVENT_COMMENT_INTERVAL_SECONDS,
  EVENT_COMMENT_MAX_CHARS,
  EVENT_COMMENT_REPORT_REASONS,
} from '@revolution/schemas/event-comment';

// 読み取りの層 (lib/event/comments.ts) は、書いた人の画像の URL を作るため lib/env.ts を読む。
// CI には .env.local が無いので、ローカルの Supabase の値に差し替える (手元でも本物の環境を読まない)
jest.mock('@/lib/env', () => {
  const local = jest
    .requireActual<typeof import('@/test-support/local-supabase')>('@/test-support/local-supabase')
    .getLocalSupabaseEnv();
  return {
    env: {
      NEXT_PUBLIC_SUPABASE_URL: local.url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.publishableKey,
      SUPABASE_SECRET_KEY: local.secretKey,
      REVIEW_PUBLIC_MEDIA_BASE_URL: 'https://img.example.test/',
    },
  };
});

/**
 * 企画のコメント (migration 0037)。本物の Postgres に対して、公開サイトのサーバーと同じく service role で関数を呼ぶ。
 * 読み取りの関数は anon でも呼ぶ (企画のページは ISR で、公開のクライアントで読むため)。
 *
 * 表は関数からしか読み書きできない (service role にも渡していない) ので、中身の確認と、間隔を空けるための
 * 時刻の書き換えはローカルの DB に直接つないで行う (localSql はローカルの DB でなければ断る)。
 *
 * 上限の値 (300 字・1 日 100 件・30 秒・会員 3 人) は、shared/schemas/event-comment.ts の定数と同じかを
 * ここで確かめる (関数の中の値と画面の文がずれないように)
 */
describe('企画のコメント', () => {
  let data: TestDataScope;
  let sql: postgres.Sql;
  let eventIds: number[];

  beforeAll(() => {
    sql = localSql();
  });
  afterAll(async () => {
    await sql.end();
  });
  beforeEach(() => {
    data = createTestDataScope();
    eventIds = [];
  });
  afterEach(async () => {
    // コメントは企画と会員を restrict で参照するので、先に消す (返信 → コメントの順。いいねと通報は cascade)
    if (eventIds.length > 0) {
      await sql`DELETE FROM public.event_comments WHERE event_id = ANY(${eventIds}) AND parent_id IS NOT NULL`;
      await sql`DELETE FROM public.event_comments WHERE event_id = ANY(${eventIds})`;
    }
    await data.cleanup();
  });

  async function event() {
    const created = await data.createEvent();
    eventIds.push(created.id);
    return created;
  }

  type CreateResult = {
    result: string;
    comment_id: number | null;
    retry_after_seconds: number | null;
    reached_daily_limit: boolean;
    category_slug: string | null;
    author_name: string | null;
    author_username: string | null;
    author_public_profile: boolean;
  };

  /** 書く。続けて書けるよう、書いた後に時刻を間隔より前へずらす (keepInterval で、ずらさない) */
  async function write(
    member: TestMember,
    eventId: number,
    body = 'たのしみ',
    options: { parentId?: number; keepInterval?: boolean } = {}
  ): Promise<CreateResult> {
    const { data: rows, error } = await data.admin.rpc('create_event_comment', {
      p_profile_id: member.userId,
      p_event_id: eventId,
      p_parent_id: options.parentId ?? null,
      p_body: body,
    });
    if (error) throw error;
    const row = (rows as CreateResult[])[0];
    if (row.result === 'created' && !options.keepInterval) await backdate(row.comment_id!, 60);
    return row;
  }

  async function backdate(commentId: number, seconds: number) {
    await sql`UPDATE public.event_comments
      SET created_at = created_at - make_interval(secs => ${seconds}) WHERE id = ${commentId}`;
  }

  async function created(member: TestMember, eventId: number, body?: string, parentId?: number) {
    const row = await write(member, eventId, body, { parentId });
    expect(row.result).toBe('created');
    return row.comment_id!;
  }

  type ListRow = {
    id: number;
    state: string;
    body: string | null;
    edited: boolean;
    like_count: number;
    reply_count: number;
    author_name: string | null;
    author_username: string | null;
    author_public_profile: boolean;
    total_count: number;
  };

  async function list(eventId: number, sort: 'new' | 'likes' = 'new', limit = 10, offset = 0) {
    const { data: rows, error } = await anonClient().rpc('list_event_comments', {
      p_event_id: eventId,
      p_sort: sort,
      p_limit: limit,
      p_offset: offset,
    });
    if (error) throw error;
    return rows as ListRow[];
  }

  async function replies(parentIds: number[], perParent = 2) {
    const { data: rows, error } = await anonClient().rpc('list_event_comment_replies', {
      p_parent_ids: parentIds,
      p_limit_per_parent: perParent,
    });
    if (error) throw error;
    return rows as Array<{ id: number; parent_id: number; body: string }>;
  }

  /** 見出しの件数 (画面と同じく、公開のクライアントで lib の関数から読む) */
  function count(eventId: number) {
    return fetchEventCommentCount(anonClient(), eventId);
  }

  async function report(commentId: number, reporter: { profileId?: string; deviceId?: string }) {
    const { data: rows, error } = await data.admin.rpc('submit_event_comment_report', {
      p_comment_id: commentId,
      p_reason_code: 'abuse',
      p_reporter_profile_id: reporter.profileId ?? null,
      p_reporter_device_id: reporter.deviceId ?? null,
    });
    if (error) throw error;
    const row = (
      rows as Array<{ result: string; auto_hidden: boolean; category_slug: string | null }>
    )[0];
    // 種別は、自動で非表示にした時だけ返る (ページを作り直すため)
    expect(row.category_slug !== null).toBe(row.auto_hidden);
    return { result: row.result, auto_hidden: row.auto_hidden };
  }

  async function remove(member: TestMember, commentId: number) {
    const { data: rows, error } = await data.admin.rpc('delete_event_comment', {
      p_profile_id: member.userId,
      p_comment_id: commentId,
    });
    if (error) throw error;
    return (
      rows as Array<{ result: string; event_id: number | null; category_slug: string | null }>
    )[0];
  }

  async function like(member: TestMember, commentId: number, liked = true) {
    const { data: rows, error } = await data.admin.rpc('set_event_comment_like', {
      p_profile_id: member.userId,
      p_comment_id: commentId,
      p_liked: liked,
    });
    if (error) throw error;
    return (rows as Array<{ result: string; like_count: number | null }>)[0];
  }

  describe('書く', () => {
    it('書いたコメントを、ログインしていない人も読める。会員の ID は返さない', async () => {
      const { id: eventId, categorySlug } = await event();
      const member = await data.createMember();
      // 書いた時に、ページを作り直すための種別と、画面に足すための本人の表示を返す
      expect(await write(member, eventId, '開催が楽しみです')).toMatchObject({
        result: 'created',
        category_slug: categorySlug,
        author_name: member.username,
        author_username: member.username,
        author_public_profile: false,
      });

      const rows = await list(eventId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        state: 'visible',
        body: '開催が楽しみです',
        edited: false,
        like_count: 0,
        reply_count: 0,
        author_name: member.username,
        author_username: member.username,
        author_public_profile: false,
        total_count: 1,
      });
      expect(JSON.stringify(rows)).not.toContain(member.userId);
      expect(await count(eventId)).toBe(1);
    });

    it(`本文は ${EVENT_COMMENT_MAX_CHARS} 字まで (絵文字も 1 字)。空白だけ・超えた物は断る`, async () => {
      const { id: eventId } = await event();
      const member = await data.createMember();

      expect((await write(member, eventId, '😀'.repeat(EVENT_COMMENT_MAX_CHARS))).result).toBe(
        'created'
      );
      expect((await write(member, eventId, 'あ'.repeat(EVENT_COMMENT_MAX_CHARS + 1))).result).toBe(
        'invalid_body'
      );
      expect((await write(member, eventId, ' 　\n')).result).toBe('invalid_body');
    });

    it('プロフィールを登録していない会員・無い企画には書けない', async () => {
      const { id: eventId } = await event();
      const notOnboarded = await data.createMember({ onboarded: false });
      const member = await data.createMember();

      expect((await write(notOnboarded, eventId)).result).toBe('not_member');
      expect((await write(member, 2_000_000_000)).result).toBe('not_found');
    });

    it(`前の投稿から ${EVENT_COMMENT_INTERVAL_SECONDS} 秒は続けて書けない (あと何秒かを返す)`, async () => {
      const { id: eventId } = await event();
      const member = await data.createMember();
      const first = await write(member, eventId, '1 件目', { keepInterval: true });

      const second = await write(member, eventId, '2 件目', { keepInterval: true });
      expect(second.result).toBe('too_soon');
      expect(second.retry_after_seconds).toBeGreaterThanOrEqual(1);
      expect(second.retry_after_seconds).toBeLessThanOrEqual(EVENT_COMMENT_INTERVAL_SECONDS);

      // 別の会員は書ける (間隔は会員ごと)
      expect((await write(await data.createMember(), eventId)).result).toBe('created');

      // 間隔が定数より短くなっていないこと (定数の少し手前ではまだ書けない)
      await backdate(first.comment_id!, EVENT_COMMENT_INTERVAL_SECONDS - 5);
      expect((await write(member, eventId, '2 件目', { keepInterval: true })).result).toBe(
        'too_soon'
      );

      await backdate(first.comment_id!, EVENT_COMMENT_INTERVAL_SECONDS + 1);
      expect((await write(member, eventId, '2 件目')).result).toBe('created');
    });

    it(`1 日 (日本時間) に ${EVENT_COMMENT_DAILY_LIMIT} 件まで。消した物も数え、前の日の分は数えない`, async () => {
      const { id: eventId } = await event();
      const member = await data.createMember();
      // 上限の 1 件前まで、今日の分を直接入れる (日本時間の 0 時の直後だけは、この準備が前の日にはみ出す)
      await sql`INSERT INTO public.event_comments (event_id, profile_id, body, created_at, deleted_at)
        SELECT ${eventId}, ${member.userId}, 'まえの分', now() - interval '1 minute',
               CASE WHEN n = 1 THEN now() END
        FROM generate_series(1, ${EVENT_COMMENT_DAILY_LIMIT - 1}) AS n`;
      await sql`INSERT INTO public.event_comments (event_id, profile_id, body, created_at)
        VALUES (${eventId}, ${member.userId}, '前の日', now() - interval '2 days')`;

      const last = await write(member, eventId, '上限の 1 件');
      expect(last).toMatchObject({ result: 'created', reached_daily_limit: true });
      expect((await write(member, eventId, 'もう 1 件')).result).toBe('daily_limit');
    });
  });

  describe('返信', () => {
    it('返信は 1 段だけ。返信先は同じ企画の、見えているコメント', async () => {
      const { id: eventId } = await event();
      const { id: otherEventId } = await event();
      const member = await data.createMember();
      const parent = await created(member, eventId, '親');
      const reply = await created(member, eventId, '返信', parent);

      expect((await write(member, eventId, '返信の返信', { parentId: reply })).result).toBe(
        'not_found'
      );
      expect((await write(member, otherEventId, '別の企画', { parentId: parent })).result).toBe(
        'not_found'
      );

      const deleted = await created(member, eventId, '消すコメント');
      await sql`UPDATE public.event_comments SET deleted_at = now() WHERE id = ${deleted}`;
      expect((await write(member, eventId, '消した物へ', { parentId: deleted })).result).toBe(
        'not_found'
      );
    });

    it('返信は古い順に、返信先ごとに件数を絞って返す。一覧の返信の数は見える物だけ', async () => {
      const { id: eventId } = await event();
      const member = await data.createMember();
      const parent = await created(member, eventId, '親');
      const ids: number[] = [];
      for (const body of ['1', '2', '3']) ids.push(await created(member, eventId, body, parent));
      // 書いた後に時刻をずらしているので、作った順と時刻の順をそろえる
      for (const [index, id] of ids.entries()) {
        await sql`UPDATE public.event_comments SET created_at = now() - make_interval(mins => ${10 - index}) WHERE id = ${id}`;
      }
      await sql`UPDATE public.event_comments SET hidden_at = now(), hidden_reason = 'boss' WHERE id = ${ids[1]}`;

      expect((await replies([parent])).map(row => row.body)).toEqual(['1', '3']);
      expect((await replies([parent], 1)).map(row => row.body)).toEqual(['1']);
      const [top] = await list(eventId);
      expect(top.reply_count).toBe(2);
      // 見出しの件数は、見えるコメントと返信の合計
      expect(await count(eventId)).toBe(3);
    });
  });

  describe('消す・直す・非表示', () => {
    it('返信が残っているコメントは、消しても置き換えの行だけを返す (本文・書いた人は返さない)', async () => {
      const { id: eventId, categorySlug } = await event();
      const member = await data.createMember();
      const withReply = await created(member, eventId, '返信のある親');
      await created(await data.createMember(), eventId, '返信', withReply);
      const alone = await created(member, eventId, '返信の無いコメント');

      for (const id of [withReply, alone]) {
        expect(await remove(member, id)).toEqual({
          result: 'deleted',
          event_id: eventId,
          category_slug: categorySlug,
        });
      }

      const rows = await list(eventId);
      expect(rows).toEqual([
        expect.objectContaining({
          id: withReply,
          state: 'deleted',
          body: null,
          author_name: null,
          author_username: null,
          like_count: 0,
          reply_count: 1,
        }),
      ]);
      expect(JSON.stringify(rows)).not.toContain('返信のある親');
      expect(await count(eventId)).toBe(1);
    });

    it('消せる・直せるのは本人だけ。非表示のコメントは直せない (消すことはできる)', async () => {
      const { id: eventId, categorySlug } = await event();
      const author = await data.createMember();
      const other = await data.createMember();
      const id = await created(author, eventId, 'はじめの文');

      const edit = async (member: TestMember, body: string) => {
        const { data: rows, error } = await data.admin.rpc('edit_event_comment', {
          p_profile_id: member.userId,
          p_comment_id: id,
          p_body: body,
        });
        if (error) throw error;
        return (
          rows as Array<{ result: string; event_id: number | null; category_slug: string | null }>
        )[0];
      };
      const notFound = { result: 'not_found', event_id: null, category_slug: null };
      expect(await edit(other, '他人が直す')).toEqual(notFound);
      expect(await remove(other, id)).toEqual(notFound);

      expect(await edit(author, 'はじめの文')).toEqual({
        result: 'updated',
        event_id: eventId,
        category_slug: categorySlug,
      });
      expect((await list(eventId))[0].edited).toBe(false);
      expect((await edit(author, '直した文')).result).toBe('updated');
      expect((await list(eventId))[0]).toMatchObject({ body: '直した文', edited: true });
      expect((await edit(author, 'あ'.repeat(EVENT_COMMENT_MAX_CHARS + 1))).result).toBe(
        'invalid_body'
      );

      await sql`UPDATE public.event_comments SET hidden_at = now(), hidden_reason = 'boss' WHERE id = ${id}`;
      expect((await edit(author, '非表示を直す')).result).toBe('not_found');
      expect(await remove(author, id)).toEqual({
        result: 'deleted',
        event_id: eventId,
        category_slug: categorySlug,
      });
    });

    it('退会した会員のコメントは残し、書いた人の名前を返さない', async () => {
      const { id: eventId } = await event();
      const member = await data.createMember();
      await created(member, eventId, '退会する人のコメント');
      await sql`UPDATE public.profiles SET withdrawn_at = now() WHERE id = ${member.userId}`;

      expect((await list(eventId))[0]).toMatchObject({
        state: 'visible',
        body: '退会する人のコメント',
        author_name: null,
        author_username: null,
      });
    });
  });

  describe('いいね', () => {
    it('会員が付け外しでき、件数はトリガが数える。自分のコメントには押せない', async () => {
      const { id: eventId } = await event();
      const author = await data.createMember();
      const reader = await data.createMember();
      const id = await created(author, eventId);

      expect(await like(author, id)).toEqual({ result: 'own', like_count: null });
      expect(await like(reader, id)).toEqual({ result: 'ok', like_count: 1 });
      expect(await like(reader, id)).toEqual({ result: 'ok', like_count: 1 });
      expect(await like(reader, id, false)).toEqual({ result: 'ok', like_count: 0 });
    });

    it('いいねが多い順に並べ、同じ数なら新しい順', async () => {
      const { id: eventId } = await event();
      const author = await data.createMember();
      const older = await created(author, eventId, '古い');
      await backdate(older, 120);
      const newer = await created(author, eventId, '新しい');
      const liked = await created(author, eventId, 'いいねが多い');
      await backdate(liked, 300);
      await like(await data.createMember(), liked);

      expect((await list(eventId, 'likes')).map(row => row.id)).toEqual([liked, newer, older]);
      expect((await list(eventId, 'new')).map(row => row.id)).toEqual([newer, older, liked]);
      // ページ送り。並べられる数はページに関係なく返す
      const second = await list(eventId, 'new', 2, 2);
      expect(second.map(row => row.id)).toEqual([liked]);
      expect(second[0].total_count).toBe(3);
    });
  });

  describe('通報', () => {
    it('理由の一覧が、画面の定数と DB の CHECK で同じ', async () => {
      const [row] = await sql<{ def: string }[]>`SELECT pg_get_constraintdef(oid) AS def
        FROM pg_constraint WHERE conname = 'event_comment_reports_reason_code_chk'`;
      const codes = [...row.def.matchAll(/'([a-z_]+)'/g)].map(m => m[1]).sort();
      expect(codes).toEqual([...EVENT_COMMENT_REPORT_REASONS].sort());
    });

    it(`異なる会員 ${EVENT_COMMENT_AUTO_HIDE_REPORTERS} 人の通報で自動で非表示になる。未ログインの通報は数えない`, async () => {
      const { id: eventId } = await event();
      const author = await data.createMember();
      const id = await created(author, eventId, '荒らし');
      await created(await data.createMember(), eventId, '返信', id);

      for (let i = 0; i < 5; i++) {
        expect(await report(id, { deviceId: randomUUID() })).toEqual({
          result: 'accepted',
          auto_hidden: false,
        });
      }
      const members = await Promise.all(
        Array.from({ length: EVENT_COMMENT_AUTO_HIDE_REPORTERS }, () => data.createMember())
      );
      for (const [index, member] of members.entries()) {
        const last = index === members.length - 1;
        expect(await report(id, { profileId: member.userId })).toEqual({
          result: 'accepted',
          auto_hidden: last,
        });
        // 同じ会員の 2 回目は数えない
        if (!last)
          expect((await report(id, { profileId: member.userId })).result).toBe('duplicate');
      }

      const [row] = await sql<{ hidden_reason: string | null }[]>`
        SELECT hidden_reason FROM public.event_comments WHERE id = ${id}`;
      expect(row.hidden_reason).toBe('auto');
      expect((await list(eventId))[0]).toMatchObject({
        state: 'hidden',
        body: null,
        author_name: null,
      });
      // 非表示のコメントへの通報は受けない
      expect((await report(id, { deviceId: randomUUID() })).result).toBe('not_found');
    });

    it('自分のコメント・消したコメントは通報できない。通報した人は会員か端末のどちらか一方', async () => {
      const { id: eventId } = await event();
      const author = await data.createMember();
      const id = await created(author, eventId);

      expect((await report(id, { profileId: author.userId })).result).toBe('not_found');
      const { error } = await data.admin.rpc('submit_event_comment_report', {
        p_comment_id: id,
        p_reason_code: 'abuse',
        p_reporter_profile_id: author.userId,
        p_reporter_device_id: randomUUID(),
      });
      expect(error?.code).toBe('22023');

      await sql`UPDATE public.event_comments SET deleted_at = now() WHERE id = ${id}`;
      expect((await report(id, { deviceId: randomUUID() })).result).toBe('not_found');
    });
  });

  describe('会員ごとの読み取り', () => {
    it('閲覧者の状態: いいねした物と自分の物。自分の非表示のコメントだけ本文を返す', async () => {
      const { id: eventId } = await event();
      const viewer = await data.createMember();
      const other = await data.createMember();
      const mine = await created(viewer, eventId, '自分の');
      const hiddenMine = await created(viewer, eventId, '自分の非表示');
      const liked = await created(other, eventId, 'いいねした');
      await created(other, eventId, '関係ない');
      await like(viewer, liked);
      await sql`UPDATE public.event_comments SET hidden_at = now(), hidden_reason = 'auto' WHERE id = ${hiddenMine}`;

      const { data: rows, error } = await data.admin.rpc('get_event_comment_viewer_state', {
        p_profile_id: viewer.userId,
        p_event_id: eventId,
      });
      expect(error).toBeNull();
      const byId = new Map(
        (rows as Array<Record<string, unknown>>).map(row => [row.comment_id, row])
      );
      expect(byId.size).toBe(3);
      expect(byId.get(mine)).toMatchObject({
        own: true,
        liked: false,
        hidden: false,
        hidden_body: null,
      });
      expect(byId.get(hiddenMine)).toMatchObject({
        own: true,
        hidden: true,
        hidden_body: '自分の非表示',
      });
      expect(byId.get(liked)).toMatchObject({ own: false, liked: true, hidden_body: null });
    });

    it('自分のコメントの一覧: 企画・返信先の名前・非表示の印。消した物は出さない', async () => {
      const ev = await event();
      const me = await data.createMember();
      const other = await data.createMember();
      const parent = await created(other, ev.id, '相手の');
      const reply = await created(me, ev.id, '返信した', parent);
      const hidden = await created(me, ev.id, '非表示');
      const deleted = await created(me, ev.id, '消した');
      await sql`UPDATE public.event_comments SET hidden_at = now(), hidden_reason = 'auto' WHERE id = ${hidden}`;
      await sql`UPDATE public.event_comments SET deleted_at = now() WHERE id = ${deleted}`;

      const { data: rows, error } = await data.admin.rpc('list_my_event_comments', {
        p_profile_id: me.userId,
        p_limit: 10,
        p_offset: 0,
      });
      expect(error).toBeNull();
      const byId = new Map((rows as Array<Record<string, unknown>>).map(row => [row.id, row]));
      expect([...byId.keys()].sort()).toEqual([reply, hidden].sort());
      expect(byId.get(reply)).toMatchObject({
        parent_id: parent,
        reply_to_name: other.username,
        event_id: ev.id,
        event_category_slug: ev.categorySlug,
        hidden: false,
        total_count: 2,
      });
      expect(byId.get(hidden)).toMatchObject({ hidden: true, body: '非表示' });
    });
  });

  describe('画面向けの形 (lib/event/comments.ts)', () => {
    it('関数の返り値を検証して直す。返信は最初の 2 件を一緒に読む', async () => {
      const { id: eventId } = await event();
      const author = await data.createMember();
      const parent = await created(author, eventId, '親');
      for (const body of ['1', '2', '3'])
        await created(await data.createMember(), eventId, body, parent);

      const page = await fetchEventComments(anonClient(), eventId, 'new');
      expect(page.total).toBe(1);
      expect(page.comments[0]).toMatchObject({
        id: parent,
        state: 'visible',
        body: '親',
        replyCount: 3,
        author: { name: author.username, username: author.username, hasPublicProfile: false },
      });
      expect(page.comments[0].replies).toHaveLength(2);
      // 最後のページの先を読んでも、件数を 0 にしない (読み飛ばした数を返す)
      expect(await fetchEventComments(anonClient(), eventId, 'new', 1)).toEqual({
        comments: [],
        total: 1,
      });

      expect(await fetchEventCommentViewerState(data.admin, author.userId, eventId)).toEqual({
        liked: [],
        own: [parent],
        ownHidden: [],
      });
      const mine = await fetchMyEventComments(data.admin, author.userId);
      expect(mine.total).toBe(1);
      expect(mine.comments[0].event.id).toBe(eventId);
    });
  });

  describe('権限', () => {
    it('表は anon・会員・service role のどれからも直接読み書きできない', async () => {
      const member = await data.createMember();
      const clients = [anonClient(), await signInAsMember(member), data.admin];
      for (const client of clients) {
        for (const table of ['event_comments', 'event_comment_likes', 'event_comment_reports']) {
          const { error } = await client.from(table).select('*').limit(1);
          expect(error?.code).toBe('42501');
        }
      }
    });

    it('書き込みの関数と会員ごとの読み取りは、anon と会員からは呼べない', async () => {
      const { id: eventId } = await event();
      const member = await data.createMember();
      const calls = [
        [
          'create_event_comment',
          { p_profile_id: member.userId, p_event_id: eventId, p_parent_id: null, p_body: 'x' },
        ],
        ['delete_event_comment', { p_profile_id: member.userId, p_comment_id: 1 }],
        [
          'submit_event_comment_report',
          {
            p_comment_id: 1,
            p_reason_code: 'spam',
            p_reporter_profile_id: null,
            p_reporter_device_id: randomUUID(),
          },
        ],
        ['get_event_comment_viewer_state', { p_profile_id: member.userId, p_event_id: eventId }],
        ['list_my_event_comments', { p_profile_id: member.userId, p_limit: 10, p_offset: 0 }],
      ] as const;
      for (const client of [anonClient(), await signInAsMember(member)]) {
        for (const [fn, args] of calls) {
          const { error } = await client.rpc(fn, args);
          expect(error?.code).toBe('42501');
        }
      }
      expect(await list(eventId)).toEqual([]);
    });
  });
});
