-- 0033: 開催ごとの写真の枚数のビュー (S4 口コミ one-more-time #173)
--
-- カードの評価の欄に、終わった開催の写真の枚数を出す (要件 §12)。数えるのは、公開中で論理削除していない
-- 口コミの、ネタバレでない口コミの写真で、非公開でない物だけ (仕様 #156「集計」)。
-- 件数が小さく、ページは ISR なので、キャッシュの列は持たない (0020 の occurrence_review_stats と同じ)。
--
-- security_invoker なので、読む役割の RLS と列の権限がそのまま効く。非公開の写真 (hidden_at) は列を
-- anon に見せていないので、ここでは条件に書かず、review_images の policy (0025) で落とす。
-- 公開のページは anon で読むので、公開中で非公開でない写真だけになる。口コミの公開・論理削除・ネタバレは
-- WHERE でも絞る (service role で読んでも、ネタバレと公開前の口コミを数えない)。
-- ⚠️ 非公開の写真を落とすのは anon の policy だけ。service role と、自分の口コミを読む会員では非公開の写真も
-- 数える。カードの枚数として正しいのは anon で読んだ時だけなので、公開のページ以外から使わない。

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint

CREATE VIEW "public"."occurrence_photo_counts"
WITH (security_invoker = on) AS
SELECT r."occurrence_id", count(*)::integer AS "photo_count"
  FROM "public"."review_images" i
  JOIN "public"."reviews" r ON r."id" = i."review_id"
 WHERE r."status" = 'published' AND r."deleted_at" IS NULL AND r."has_spoiler" = false
 GROUP BY r."occurrence_id";
--> statement-breakpoint

REVOKE ALL ON TABLE "public"."occurrence_photo_counts" FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT ON TABLE "public"."occurrence_photo_counts" TO anon, authenticated, service_role;
