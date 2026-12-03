import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { drizzle } from 'drizzle-orm/postgres-js';
import type postgres from 'postgres';

import { applyTitleMedia, executeTitleAdditions, mergeTitleInto } from '@/lib/ingest/execute-ingest';
import { localSql } from '@/test-support/local-supabase';

/**
 * 取り込みが辞書から作品を作り (executeTitleAdditions)、記事の媒体を貯める (applyTitleMedia) ことと、
 * seed が作品を親にまとめる (mergeTitleInto) ことを、ローカルの実 DB で確かめる
 * (migration 0035 の titles.media / media_locked、0036 の private.merge_title)。
 * テストの作品は `test-title-additions-` で始まる slug で作り、最後に消す。
 */
const SLUG = 'test-title-additions-a';

describe('取り込みが辞書から作品を作り、媒体を貯める', () => {
  let sql: postgres.Sql;
  let db: ReturnType<typeof drizzle>;

  beforeAll(() => {
    sql = localSql();
    db = drizzle(sql);
  });

  afterAll(async () => {
    await sql`DELETE FROM title_aliases WHERE title_id IN (SELECT id FROM titles WHERE slug LIKE 'test-title-additions-%')`;
    await sql`DELETE FROM titles WHERE slug LIKE 'test-title-additions-%'`;
    await sql.end();
  });

  it('作品と別名を作り、2 回目は何もしない', async () => {
    const plan = {
      titles: [{ slug: SLUG, name: 'テスト辞書作品' }],
      renames: [],
      titleAliases: [{ alias: 'テスト辞書作品', titleSlug: SLUG }],
    };
    expect(await executeTitleAdditions(db, plan)).toEqual({ created: 1, renamed: 0 });
    expect(await executeTitleAdditions(db, plan)).toEqual({ created: 0, renamed: 0 });

    const [row] = await sql`SELECT t.name, t.kind, t.media, t.media_locked, a.alias
      FROM titles t JOIN title_aliases a ON a.title_id = t.id WHERE t.slug = ${SLUG}`;
    expect(row).toEqual({ name: 'テスト辞書作品', kind: null, media: [], media_locked: false, alias: 'テスト辞書作品' });
  });

  it('辞書で slug が変わった作品は、作らずに改名し、旧い slug を別名に残す', async () => {
    const from = 'test-title-additions-old';
    const to = 'test-title-additions-new';
    const [{ id }] = await sql`INSERT INTO titles (slug, name) VALUES (${from}, '改名する作品') RETURNING id`;
    const plan = { titles: [], renames: [{ from, to }], titleAliases: [{ alias: from, titleSlug: to }] };
    expect(await executeTitleAdditions(db, plan)).toEqual({ created: 0, renamed: 1 });
    expect(await executeTitleAdditions(db, plan)).toEqual({ created: 0, renamed: 0 });
    const [row] = await sql`SELECT t.id, t.slug, a.alias FROM titles t JOIN title_aliases a ON a.title_id = t.id WHERE t.slug = ${to}`;
    expect(row).toEqual({ id, slug: to, alias: from });
  });

  it('作品を親にまとめ (mergeTitleInto)、2 回目は何もしない', async () => {
    const parent = 'test-title-additions-parent';
    const child = 'test-title-additions-child';
    await sql`INSERT INTO titles (slug, name) VALUES (${parent}, '親の作品'), (${child}, '子の作品')`;
    await sql`INSERT INTO title_aliases (alias, title_id) SELECT 'test-title-additions-child-alias', id FROM titles WHERE slug = ${child}`;

    expect(await mergeTitleInto(db, { from: child, fromName: '子の作品', into: parent })).toBe(true);
    expect(await mergeTitleInto(db, { from: child, fromName: '子の作品', into: parent })).toBe(false);
    const rows = await sql`SELECT slug FROM titles WHERE slug IN (${parent}, ${child})`;
    expect(rows.map((r) => r.slug)).toEqual([parent]);
    const [alias] = await sql`SELECT t.slug FROM title_aliases a JOIN titles t ON t.id = a.title_id
      WHERE a.alias = 'test-title-additions-child-alias'`;
    expect(alias.slug).toBe(parent);
  });

  it('媒体を和集合で足し (順を保つ)、もう持っている時と媒体を固定した作品には書かない', async () => {
    const [{ id }] = await sql`SELECT id FROM titles WHERE slug = ${SLUG}`;
    const titleId = Number(id);

    expect(await applyTitleMedia(db, new Map([[titleId, ['manga']]]))).toBe(1);
    expect(await applyTitleMedia(db, new Map([[titleId, ['manga']]]))).toBe(0);
    expect(await applyTitleMedia(db, new Map([[titleId, ['anime', 'manga']]]))).toBe(1);
    const [afterUnion] = await sql`SELECT media FROM titles WHERE id = ${titleId}`;
    expect(afterUnion.media).toEqual(['manga', 'anime']);

    await sql`UPDATE titles SET media_locked = true WHERE id = ${titleId}`;
    expect(await applyTitleMedia(db, new Map([[titleId, ['game']]]))).toBe(0);
    const [locked] = await sql`SELECT media FROM titles WHERE id = ${titleId}`;
    expect(locked.media).toEqual(['manga', 'anime']);
  });
});
