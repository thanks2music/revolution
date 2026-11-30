-- 0034: 取り込み専用の DB ロール ingest_writer (S3、one-more-time #371)
--
-- 記事のマージで、企画・開催と作品・会場の一覧を staging と production に書く CI の取り込み (seed:masters と
-- ingest:occurrences) が使う。postgres のパスワードを CI に置かずに済むよう、書くテーブルと操作を絞った
-- ロールを分ける (Supabase の Postgres Roles: "we recommend that you create a new user for every service")。
--
-- - ログインのパスワードは git に置かない。このファイルでは NOLOGIN で作り、各環境で一度だけ
--   `ALTER ROLE ingest_writer WITH LOGIN PASSWORD '…'` を流す (手順は private の取り込みの運用手順書)
-- - pooler では `ingest_writer.<project ref>` で接続する
-- - RLS は BYPASSRLS ではなく、このロールに宛てた policy で開ける (Supabase の RLS の docs は、
--   BYPASSRLS を持つロールのログイン情報を共有しないよう求めている)。UPDATE には SELECT の policy も要る
-- - 消す操作 (DELETE) は持たせない。別名と企画の結び付き (ON CONFLICT DO NOTHING) には UPDATE も持たせない。取り込みと seed は upsert だけで、行を消さない
-- - categories は読むだけ (種別の 5 件は migration で入れる)

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ingest_writer') THEN
    CREATE ROLE ingest_writer NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "public" TO ingest_writer;
--> statement-breakpoint
GRANT SELECT ON TABLE "public"."categories" TO ingest_writer;
--> statement-breakpoint
-- upsert で更新する表 (ON CONFLICT DO UPDATE / 改名 / 開催の訂正)。INSERT は表の単位で渡す
-- (drizzle の INSERT は、値を渡さない列も DEFAULT として列の一覧に並べるため、列の単位にすると通らない)。
-- UPDATE は、取り込みと seed が書き換える列だけにする (口コミの集計 rating_sum / rating_count や
-- 中止 cancelled_at などは書き換えられない)
GRANT SELECT, INSERT ON TABLE
  "public"."titles", "public"."venues", "public"."events", "public"."occurrences"
  TO ingest_writer;
--> statement-breakpoint
GRANT UPDATE ("slug", "name", "kind") ON TABLE "public"."titles" TO ingest_writer;
--> statement-breakpoint
GRANT UPDATE ("name", "prefecture", "city", "address") ON TABLE "public"."venues" TO ingest_writer;
--> statement-breakpoint
GRANT UPDATE ("name", "primary_category_id", "official_url") ON TABLE "public"."events" TO ingest_writer;
--> statement-breakpoint
GRANT UPDATE ("venue_id", "venue_label", "starts_on", "ends_on", "verified") ON TABLE "public"."occurrences" TO ingest_writer;
--> statement-breakpoint
-- 足すだけの表 (ON CONFLICT DO NOTHING。更新しない)
GRANT SELECT, INSERT ON TABLE
  "public"."title_aliases", "public"."venue_aliases", "public"."event_titles", "public"."event_categories"
  TO ingest_writer;
--> statement-breakpoint
CREATE POLICY "categories_ingest_select" ON "public"."categories" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "titles_ingest_select" ON "public"."titles" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "titles_ingest_insert" ON "public"."titles" FOR INSERT TO ingest_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "titles_ingest_update" ON "public"."titles" FOR UPDATE TO ingest_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "title_aliases_ingest_select" ON "public"."title_aliases" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "title_aliases_ingest_insert" ON "public"."title_aliases" FOR INSERT TO ingest_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "venues_ingest_select" ON "public"."venues" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "venues_ingest_insert" ON "public"."venues" FOR INSERT TO ingest_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "venues_ingest_update" ON "public"."venues" FOR UPDATE TO ingest_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "venue_aliases_ingest_select" ON "public"."venue_aliases" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "venue_aliases_ingest_insert" ON "public"."venue_aliases" FOR INSERT TO ingest_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "events_ingest_select" ON "public"."events" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "events_ingest_insert" ON "public"."events" FOR INSERT TO ingest_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "events_ingest_update" ON "public"."events" FOR UPDATE TO ingest_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "event_titles_ingest_select" ON "public"."event_titles" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "event_titles_ingest_insert" ON "public"."event_titles" FOR INSERT TO ingest_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "event_categories_ingest_select" ON "public"."event_categories" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "event_categories_ingest_insert" ON "public"."event_categories" FOR INSERT TO ingest_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "occurrences_ingest_select" ON "public"."occurrences" FOR SELECT TO ingest_writer USING (true);
--> statement-breakpoint
CREATE POLICY "occurrences_ingest_insert" ON "public"."occurrences" FOR INSERT TO ingest_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "occurrences_ingest_update" ON "public"."occurrences" FOR UPDATE TO ingest_writer USING (true) WITH CHECK (true);
