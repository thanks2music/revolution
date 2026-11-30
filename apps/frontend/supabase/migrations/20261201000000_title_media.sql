-- 0035: 作品の媒体を集まりで持つ (titles.media / titles.media_locked、one-more-time #371)
--
-- 作品の種別 kind (1 値) を、媒体の集まり media に置き換える。ヒロアカのように漫画とアニメの両方である
-- 作品や、コラボの作品ごとに違う媒体 (YouTuber とキャラクターなど) を表すため。
--
-- - media の値は shared/schemas/media-type.ts の TITLE_MEDIA_VALUES (other は作品の媒体として持たない)
-- - 記事の event_data.title_media から、取り込みが和集合で貯める
-- - media_locked が true の作品は、手書きの辞書の media が正 (seed が置き換え、取り込みは足さない)
-- - kind は NULL 可にする (辞書に kind だけがある作品は seed が media に写す。列の削除は別の Issue)
-- - 取り込み専用のロール ingest_writer (0034) に、media と media_locked の UPDATE を足す

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint

ALTER TABLE "titles" ALTER COLUMN "kind" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "media" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "media_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "titles" ADD CONSTRAINT "titles_media_allowed" CHECK ("titles"."media" <@ ARRAY['anime','anime_movie','manga','game','vtuber','youtuber','idol','utaite','voice_actor','vocaloid','character','movie','drama','tokusatsu','musician','sports','novel','stage','picture_book','art','comedian','tv_program']::text[]);--> statement-breakpoint

-- 今ある作品の kind を media に写す (other は媒体を持たない)。次の seed と取り込みが媒体を足していく
UPDATE "titles" SET "media" = ARRAY["kind"]::text[] WHERE "kind" IN ('anime', 'manga', 'game', 'novel');--> statement-breakpoint

GRANT UPDATE ("media", "media_locked") ON TABLE "public"."titles" TO ingest_writer;
