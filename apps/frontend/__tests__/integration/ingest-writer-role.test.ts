import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type postgres from 'postgres';

import { localSql } from '@/test-support/local-supabase';

/**
 * 取り込み専用のロール ingest_writer (migration 0034) の権限を、ローカルの実 DB で確かめる。
 *
 * CI の取り込み (seed:masters と ingest:occurrences) はこのロールで staging と production に書く。
 * 取り込みが使う upsert・改名と、作品を親にまとめる関数 (0036) が通り、それ以外 (消す・口コミや会員の表を読む・
 * 別名を書き換える) が拒まれることを固定する。
 *
 * パスワードは migration に置かない (各環境で手で設定する) ので、ここではログインせず、
 * 1 つのトランザクションの中でロールを借りて (SET LOCAL ROLE) 確かめ、最後に巻き戻す。
 */
const ROLLBACK = Symbol('rollback');

async function asIngestWriter(
  sql: postgres.Sql,
  fn: (tx: postgres.TransactionSql) => Promise<void>,
): Promise<void> {
  await sql
    .begin(async (tx) => {
      // postgres は CREATEROLE で作ったロールの ADMIN を持つが、SET の権限は持たない (PostgreSQL 16 以降)
      await tx`GRANT ingest_writer TO current_user`;
      await tx`SET LOCAL ROLE ingest_writer`;
      await fn(tx);
      throw ROLLBACK;
    })
    .catch((error: unknown) => {
      if (error !== ROLLBACK) throw error;
    });
}

/** 拒まれるはずの文を、トランザクションを壊さないよう savepoint の中で流す */
function denied(tx: postgres.TransactionSql, run: (sp: postgres.TransactionSql) => Promise<unknown>) {
  return expect(tx.savepoint(run)).rejects.toMatchObject({ code: '42501' });
}

describe('取り込み専用のロール ingest_writer', () => {
  let sql: postgres.Sql;

  beforeAll(() => {
    sql = localSql();
  });

  afterAll(async () => {
    await sql.end();
  });

  it('取り込みと seed が使う upsert と改名ができる', async () => {
    await asIngestWriter(sql, async (tx) => {
      const [title] = await tx`
        INSERT INTO titles (slug, name, kind, media) VALUES ('test-ingest-writer-title', 'テスト作品', 'anime', '{anime}')
        ON CONFLICT (slug) DO UPDATE SET name = excluded.name RETURNING id`;
      await tx`
        INSERT INTO titles (slug, name, kind) VALUES ('test-ingest-writer-title', 'テスト作品 改', 'anime')
        ON CONFLICT (slug) DO UPDATE SET name = excluded.name`;
      await tx`UPDATE titles SET slug = 'test-ingest-writer-title2' WHERE id = ${title.id}`;
      // 作品の媒体 (0035): seed は手書きの media を固定、無ければ和集合で足す。取り込みも和集合で足す
      await tx`
        INSERT INTO titles (slug, name, kind, media, media_locked)
        VALUES ('test-ingest-writer-title2', 'テスト作品 改', 'anime', '{manga}', false)
        ON CONFLICT (slug) DO UPDATE SET
          media = CASE WHEN excluded.media_locked THEN excluded.media
            ELSE ARRAY(SELECT m FROM unnest(titles.media || excluded.media) WITH ORDINALITY AS t(m, i) GROUP BY m ORDER BY min(i)) END,
          media_locked = excluded.media_locked`;
      const [withMedia] = await tx`SELECT media FROM titles WHERE id = ${title.id}`;
      expect(withMedia.media).toEqual(['anime', 'manga']);
      await tx`INSERT INTO titles (slug, name, media) VALUES ('test-ingest-writer-title3', '辞書から作る作品', '{youtuber}')`;
      await tx`
        INSERT INTO title_aliases (alias, title_id) VALUES ('test-ingest-writer-alias', ${title.id})
        ON CONFLICT DO NOTHING`;

      await tx`
        INSERT INTO venues (slug, name) VALUES ('test-ingest-writer-venue', 'テスト会場')
        ON CONFLICT (slug) DO UPDATE SET name = excluded.name`;

      const [category] = await tx`SELECT id FROM categories LIMIT 1`;
      const [event] = await tx`
        INSERT INTO events (slug, name, primary_category_id)
        VALUES ('test-ingest-writer-event', 'テスト企画', ${category.id})
        ON CONFLICT (slug) DO UPDATE SET name = excluded.name RETURNING id`;
      await tx`INSERT INTO event_titles (event_id, title_id) VALUES (${event.id}, ${title.id}) ON CONFLICT DO NOTHING`;
      await tx`
        INSERT INTO event_categories (event_id, category_id) VALUES (${event.id}, ${category.id})
        ON CONFLICT DO NOTHING`;
      const [occurrence] = await tx`
        INSERT INTO occurrences (event_id, slug, starts_on, verified)
        VALUES (${event.id}, 'test-ingest-writer-occ', '2026-12-01', false) RETURNING id`;
      // 別の取り込みが先に同じ開催を入れていた時の upsert (execute-ingest.ts の insert の枝)
      await tx`
        INSERT INTO occurrences (event_id, slug, starts_on, verified)
        VALUES (${event.id}, 'test-ingest-writer-occ', '2026-12-02', false)
        ON CONFLICT (event_id, slug) DO UPDATE SET starts_on = excluded.starts_on, verified = excluded.verified`;
      const [updated] = await tx`UPDATE occurrences SET verified = true WHERE id = ${occurrence.id} RETURNING verified`;

      expect(updated.verified).toBe(true);
      // 承認前の開催も読める (取り込みは既存の開催を全件読んで insert / update を決める)
      const [{ count }] = await tx`SELECT count(*)::int AS count FROM occurrences WHERE id = ${occurrence.id}`;
      expect(count).toBe(1);
    });
  });

  it('消す操作・種別への書き込み・別名と取り込みに関係の無い列の書き換えは拒まれる', async () => {
    await asIngestWriter(sql, async (tx) => {
      await denied(tx, (sp) => sp`DELETE FROM events WHERE slug = 'test-ingest-writer-none'`);
      await denied(tx, (sp) => sp`DELETE FROM occurrences WHERE slug = 'test-ingest-writer-none'`);
      await denied(tx, (sp) => sp`INSERT INTO categories (slug, name) VALUES ('test-x', 'x')`);
      await denied(tx, (sp) => sp`UPDATE title_aliases SET alias = 'test-y' WHERE alias = 'test-x'`);
      // UPDATE は取り込みが書き換える列だけ。口コミの集計と中止の列は書き換えられない
      await denied(tx, (sp) => sp`UPDATE occurrences SET rating_sum = 0 WHERE slug = 'test-ingest-writer-none'`);
      await denied(tx, (sp) => sp`UPDATE occurrences SET cancelled_at = now() WHERE slug = 'test-ingest-writer-none'`);
    });
  });

  it('作品を親にまとめる関数 private.merge_title (0036) を呼べ、企画の結び付き・別名・媒体を親へ移して子の行を消す', async () => {
    await asIngestWriter(sql, async (tx) => {
      const [parent] = await tx`
        INSERT INTO titles (slug, name, media) VALUES ('test-merge-parent', '親', '{manga}') RETURNING id`;
      const [child] = await tx`
        INSERT INTO titles (slug, name, media) VALUES ('test-merge-child', '子', '{anime,manga}') RETURNING id`;
      const [category] = await tx`SELECT id FROM categories LIMIT 1`;
      const [shared] = await tx`
        INSERT INTO events (slug, name, primary_category_id) VALUES ('test-merge-shared', '親と子の企画', ${category.id}) RETURNING id`;
      const [childOnly] = await tx`
        INSERT INTO events (slug, name, primary_category_id) VALUES ('test-merge-child-only', '子だけの企画', ${category.id}) RETURNING id`;
      await tx`INSERT INTO event_titles (event_id, title_id) VALUES
        (${shared.id}, ${parent.id}), (${shared.id}, ${child.id}), (${childOnly.id}, ${child.id})`;
      await tx`INSERT INTO title_aliases (alias, title_id) VALUES ('test-merge-child-alias', ${child.id})`;

      // 直接は消せない (DELETE は持たせない)。関数を通した時だけ消える
      await denied(tx, (sp) => sp`DELETE FROM titles WHERE id = ${child.id}`);
      await denied(tx, (sp) => sp`DELETE FROM event_titles WHERE title_id = ${child.id}`);

      // 子の作品名が、呼ぶ側が読んだ名前と違えば止める (計画の後に行が変わった時や slug の取り違え)
      await expect(
        tx.savepoint((sp) => sp`SELECT private.merge_title('test-merge-child', '別の作品', 'test-merge-parent')`),
      ).rejects.toThrow(/not the expected one/);
      // 親の行が無ければ何もしない (子の行と結び付きを残す)
      const [{ merged: noParent }] = await tx`
        SELECT private.merge_title('test-merge-child', '子', 'test-merge-missing') AS merged`;
      expect(noParent).toBe(false);
      const [{ count: kept }] = await tx`SELECT count(*)::int AS count FROM event_titles WHERE title_id = ${child.id}`;
      expect(kept).toBe(2);

      const [{ merged }] = await tx`SELECT private.merge_title('test-merge-child', '子', 'test-merge-parent') AS merged`;
      expect(merged).toBe(true);
      const links = await tx`SELECT event_id FROM event_titles WHERE title_id = ${parent.id} ORDER BY event_id`;
      expect(links.map((r) => r.event_id)).toEqual([shared.id, childOnly.id].sort((a, b) => Number(a) - Number(b)));
      const [{ count: childLinks }] = await tx`SELECT count(*)::int AS count FROM event_titles WHERE title_id = ${child.id}`;
      expect(childLinks).toBe(0);
      const [alias] = await tx`SELECT title_id FROM title_aliases WHERE alias = 'test-merge-child-alias'`;
      expect(alias.title_id).toBe(parent.id);
      const [parentRow] = await tx`SELECT media FROM titles WHERE id = ${parent.id}`;
      expect(parentRow.media).toEqual(['manga', 'anime']);
      const [{ count: childRows }] = await tx`SELECT count(*)::int AS count FROM titles WHERE id = ${child.id}`;
      expect(childRows).toBe(0);

      // 2 回目 (子の行が無い) は何もしない
      const [{ merged: again }] = await tx`SELECT private.merge_title('test-merge-child', '子', 'test-merge-parent') AS merged`;
      expect(again).toBe(false);

      // 媒体を固定した親には、子の媒体を足さない
      await tx`INSERT INTO titles (slug, name, media) VALUES ('test-merge-child2', '子2', '{game}')`;
      await tx`UPDATE titles SET media_locked = true WHERE id = ${parent.id}`;
      const [{ merged: locked }] = await tx`
        SELECT private.merge_title('test-merge-child2', '子2', 'test-merge-parent') AS merged`;
      expect(locked).toBe(true);
      const [lockedParent] = await tx`SELECT media FROM titles WHERE id = ${parent.id}`;
      expect(lockedParent.media).toEqual(['manga', 'anime']);
    });
  });

  it('merge_title は ingest_writer のほかの API のロール (anon・authenticated・service_role) からは呼べない', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const [{ allowed }] = await sql`
        SELECT has_function_privilege(${role}, 'private.merge_title(text, text, text)', 'EXECUTE') AS allowed`;
      expect({ role, allowed }).toEqual({ role, allowed: false });
    }
  });

  it('private の関数のうち ingest_writer が呼べるのは merge_title だけ (後から足す関数で実行権限を外し忘れた時に気づく)', async () => {
    const rows = await sql`
      SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'private' AND has_function_privilege('ingest_writer', p.oid, 'EXECUTE')`;
    expect(rows.map((r) => r.proname)).toEqual(['merge_title']);
  });

  it('取り込みに関係の無い表 (口コミ・会員) は読めない', async () => {
    await asIngestWriter(sql, async (tx) => {
      await denied(tx, (sp) => sp`SELECT 1 FROM reviews LIMIT 1`);
      await denied(tx, (sp) => sp`SELECT 1 FROM profiles LIMIT 1`);
    });
  });
});
