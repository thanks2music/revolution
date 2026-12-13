-- 0037: 企画のコメント (企画ページのブラッシュアップ、2026-12 の Figma `328:2154`・`332:1515`・`332:1663`・`333:1559`)
--
-- 行ったかどうかを問わず、会員が企画について短い文を書く。読むのは誰でもできる。返信は 1 段だけ。
-- AI の審査をせず、書いたらすぐ公開する。その代わりの守り (2026-12-08 BOSS 決定。値は shared/schemas/event-comment.ts と同じ):
--
-- - 本文は 1〜300 字
-- - 1 人 1 日 100 件まで (コメントと返信の合計。日本時間の 0 時に戻る。消した物も数える)
-- - 前の投稿から 30 秒は次を投稿できない
-- - 異なる会員 3 人の未処理の通報で自動の非表示。未ログインの通報は数えない。戻すのは BOSS だけ (管理アプリ)
--
-- 表は 3 つとも関数からしか読み書きしない。RLS を有効にし、policy は置かず、anon / authenticated / service_role から
-- 表の権限を外す (口コミの通報 0028 と同じ形)。
--
-- - 書き込みの関数は service_role だけが呼ぶ。公開サイトのサーバーが、会員を確かめてから (getCurrentMember)
--   その会員の profiles.id を渡す。anon / authenticated には渡さない (サーバーを通らない書き込みを止めるため)
-- - 読み取りの関数 (一覧・返信・件数) は anon も呼べる。消した・非表示のコメントの本文と書いた人は返さない
--   (返信が残っている時だけ、置き換えの表示のために行を返す)。会員の profiles.id は返さない
-- - 書いた人の表示名は、関数の中で profiles から読む。profiles の SELECT の policy (口コミを公開した会員だけ、0018) は
--   広げない。コメントを書いた会員の名前は、そのコメントの横にだけ出る
-- - 関数は SECURITY DEFINER で、search_path を空にし、名前はすべて schema 付きで書く

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint
CREATE TABLE "event_comment_likes" (
	"comment_id" bigint NOT NULL,
	"profile_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_comment_likes_comment_id_profile_id_pk" PRIMARY KEY("comment_id","profile_id")
);
--> statement-breakpoint
ALTER TABLE "event_comment_likes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "event_comment_reports" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "event_comment_reports_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"comment_id" bigint NOT NULL,
	"reason_code" text NOT NULL,
	"reporter_profile_id" uuid,
	"reporter_device_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"handled_at" timestamp with time zone,
	"handled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_comment_reports_reason_code_chk" CHECK ("event_comment_reports"."reason_code" IN ('personal_info', 'abuse', 'spam', 'resale', 'spoiler', 'other')),
	CONSTRAINT "event_comment_reports_reporter_chk" CHECK ("event_comment_reports"."reporter_profile_id" IS NULL OR "event_comment_reports"."reporter_device_id" IS NULL),
	CONSTRAINT "event_comment_reports_status_chk" CHECK ("event_comment_reports"."status" IN ('open', 'handled')),
	CONSTRAINT "event_comment_reports_handled_chk" CHECK (("event_comment_reports"."status" = 'open' AND "event_comment_reports"."handled_at" IS NULL AND "event_comment_reports"."handled_by" IS NULL) OR ("event_comment_reports"."status" = 'handled' AND "event_comment_reports"."handled_at" IS NOT NULL AND "event_comment_reports"."handled_by" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "event_comment_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "event_comments" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "event_comments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"event_id" bigint NOT NULL,
	"profile_id" uuid NOT NULL,
	"parent_id" bigint,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"hidden_at" timestamp with time zone,
	"hidden_reason" text,
	"like_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "event_comments_body_chk" CHECK (char_length("event_comments"."body") <= 300 AND btrim("event_comments"."body", E' \t\n\r　') <> ''),
	CONSTRAINT "event_comments_hidden_chk" CHECK (("event_comments"."hidden_at" IS NULL AND "event_comments"."hidden_reason" IS NULL) OR ("event_comments"."hidden_at" IS NOT NULL AND "event_comments"."hidden_reason" IN ('auto', 'boss'))),
	CONSTRAINT "event_comments_like_count_chk" CHECK ("event_comments"."like_count" >= 0),
	CONSTRAINT "event_comments_parent_chk" CHECK ("event_comments"."parent_id" IS NULL OR "event_comments"."parent_id" <> "event_comments"."id")
);
--> statement-breakpoint
ALTER TABLE "event_comments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "event_comment_likes" ADD CONSTRAINT "event_comment_likes_comment_id_event_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."event_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_comment_likes" ADD CONSTRAINT "event_comment_likes_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_comment_reports" ADD CONSTRAINT "event_comment_reports_comment_id_event_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."event_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_comment_reports" ADD CONSTRAINT "event_comment_reports_reporter_profile_id_profiles_id_fk" FOREIGN KEY ("reporter_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_comments" ADD CONSTRAINT "event_comments_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_comments" ADD CONSTRAINT "event_comments_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_comments" ADD CONSTRAINT "event_comments_parent_id_event_comments_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."event_comments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_comment_likes_profile_idx" ON "event_comment_likes" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_comment_reports_open_member_uniq" ON "event_comment_reports" USING btree ("comment_id","reporter_profile_id") WHERE "event_comment_reports"."status" = 'open' AND "event_comment_reports"."reporter_profile_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "event_comment_reports_open_device_uniq" ON "event_comment_reports" USING btree ("comment_id","reporter_device_id") WHERE "event_comment_reports"."status" = 'open' AND "event_comment_reports"."reporter_device_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "event_comment_reports_comment_idx" ON "event_comment_reports" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "event_comment_reports_reporter_profile_idx" ON "event_comment_reports" USING btree ("reporter_profile_id");--> statement-breakpoint
CREATE INDEX "event_comments_event_idx" ON "event_comments" USING btree ("event_id","created_at");--> statement-breakpoint
CREATE INDEX "event_comments_parent_idx" ON "event_comments" USING btree ("parent_id","created_at");--> statement-breakpoint
CREATE INDEX "event_comments_profile_idx" ON "event_comments" USING btree ("profile_id","created_at");
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- 表の権限: 関数だけが読み書きする
-- ───────────────────────────────────────────────

REVOKE ALL ON TABLE "public"."event_comments", "public"."event_comment_likes", "public"."event_comment_reports"
  FROM anon, authenticated, service_role;
--> statement-breakpoint
REVOKE ALL ON SEQUENCE "public"."event_comments_id_seq", "public"."event_comment_reports_id_seq"
  FROM anon, authenticated, service_role;
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- いいねの件数 (event_comments.like_count) をトリガが数える
-- ───────────────────────────────────────────────

CREATE FUNCTION private.apply_event_comment_like_delta()
RETURNS trigger
SET search_path = ''
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.event_comments SET like_count = like_count + 1 WHERE id = NEW.comment_id;
  ELSE
    UPDATE public.event_comments SET like_count = like_count - 1 WHERE id = OLD.comment_id;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION private.apply_event_comment_like_delta() FROM public;
--> statement-breakpoint
CREATE TRIGGER "trg_event_comment_likes_delta"
  AFTER INSERT OR DELETE ON "public"."event_comment_likes"
  FOR EACH ROW EXECUTE FUNCTION private.apply_event_comment_like_delta();
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- 関数の中で使う小さな部品 (private。外からは呼べない)
-- ───────────────────────────────────────────────

-- 書いた人の表示名。表示名が空なら ID 名。退会した会員は null (画面は「退会済みユーザー」)
CREATE FUNCTION private.event_comment_author_name(p_display_name text, p_username text, p_withdrawn_at timestamptz)
RETURNS text
IMMUTABLE
SET search_path = ''
LANGUAGE sql
AS $$
  SELECT CASE WHEN p_withdrawn_at IS NULL THEN coalesce(nullif(p_display_name, ''), p_username) END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION private.event_comment_author_name(text, text, timestamptz) FROM public;
--> statement-breakpoint

-- 企画のページの URL の種別 (書いた・直した・消した・非表示にした後に、ページを作り直すため)
CREATE FUNCTION private.event_category_slug(p_event_id bigint)
RETURNS text
STABLE
SET search_path = ''
LANGUAGE sql
AS $$
  SELECT cat.slug
  FROM public.events e
  JOIN public.categories cat ON cat.id = e.primary_category_id
  WHERE e.id = p_event_id;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION private.event_category_slug(bigint) FROM public;
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- 書く・返信する
-- ───────────────────────────────────────────────

-- 結果 (result):
--   created      書いた (comment_id。reached_daily_limit = この 1 件で 1 日の上限に達した。Slack で BOSS に知らせる)
--   invalid_body 本文が空か 300 字を超える (サーバーが先に確かめるので、ふつうは来ない)
--   not_member   会員でない (退会した・プロフィールを登録していない)
--   not_found    企画が無い。返信先が無い・消された・非表示・返信 (返信には返信できない)・別の企画
--   too_soon     前の投稿から 30 秒たっていない (retry_after_seconds = あと何秒)
--   daily_limit  今日 (日本時間) はもう 100 件書いた
-- created の時だけ、企画の URL の種別 (category_slug) と、書いた本人の表示 (author_*) を返す
-- 会員の行を FOR UPDATE で押さえてから数える (同時に送っても上限と間隔を超えない)
CREATE FUNCTION public.create_event_comment(
  p_profile_id uuid,
  p_event_id bigint,
  p_parent_id bigint,
  p_body text
)
RETURNS TABLE (
  result text,
  comment_id bigint,
  retry_after_seconds integer,
  reached_daily_limit boolean,
  category_slug text,
  author_name text,
  author_username text,
  author_avatar_key text,
  author_public_profile boolean
)
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
  v_last timestamptz;
  v_today integer;
  v_id bigint;
BEGIN
  IF p_body IS NULL OR btrim(p_body, E' \t\n\r　') = '' OR char_length(p_body) > 300 THEN
    RETURN QUERY SELECT 'invalid_body'::text, NULL::bigint, NULL::integer, false, NULL::text, NULL::text, NULL::text, NULL::text, false;
    RETURN;
  END IF;

  PERFORM 1 FROM public.profiles pr
  WHERE pr.id = p_profile_id AND pr.withdrawn_at IS NULL AND pr.username IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_member'::text, NULL::bigint, NULL::integer, false, NULL::text, NULL::text, NULL::text, NULL::text, false;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.events e WHERE e.id = p_event_id) THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::bigint, NULL::integer, false, NULL::text, NULL::text, NULL::text, NULL::text, false;
    RETURN;
  END IF;
  IF p_parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.event_comments pc
    WHERE pc.id = p_parent_id
      AND pc.event_id = p_event_id
      AND pc.parent_id IS NULL
      AND pc.deleted_at IS NULL
      AND pc.hidden_at IS NULL
  ) THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::bigint, NULL::integer, false, NULL::text, NULL::text, NULL::text, NULL::text, false;
    RETURN;
  END IF;

  SELECT max(c.created_at) INTO v_last FROM public.event_comments c WHERE c.profile_id = p_profile_id;
  IF v_last IS NOT NULL AND v_last > now() - interval '30 seconds' THEN
    RETURN QUERY SELECT
      'too_soon'::text,
      NULL::bigint,
      greatest(1, ceil(extract(epoch FROM (v_last + interval '30 seconds' - now()))))::integer,
      false,
      NULL::text, NULL::text, NULL::text, NULL::text, false;
    RETURN;
  END IF;

  SELECT count(*)::integer INTO v_today
  FROM public.event_comments c
  WHERE c.profile_id = p_profile_id
    AND c.created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo');
  IF v_today >= 100 THEN
    RETURN QUERY SELECT 'daily_limit'::text, NULL::bigint, NULL::integer, false, NULL::text, NULL::text, NULL::text, NULL::text, false;
    RETURN;
  END IF;

  INSERT INTO public.event_comments (event_id, profile_id, parent_id, body)
  VALUES (p_event_id, p_profile_id, p_parent_id, p_body)
  RETURNING id INTO v_id;

  -- 書いた本人の表示 (書いた直後の画面に足すため。会員の行は上で押さえてある)
  RETURN QUERY SELECT
    'created'::text,
    v_id,
    NULL::integer,
    v_today + 1 = 100,
    private.event_category_slug(p_event_id),
    private.event_comment_author_name(pr.display_name, pr.username, pr.withdrawn_at),
    pr.username,
    pr.avatar_public_key,
    pr.published_review_count > 0
  FROM public.profiles pr
  WHERE pr.id = p_profile_id;
END;
$$;
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- 直す・消す (本人だけ)
-- ───────────────────────────────────────────────

-- 直せるのは、消していない・非表示でない、本人のコメント。期限は無い。本文が同じなら、編集済みにしない。
-- 結果: updated / invalid_body / not_found。event_id と category_slug = 企画と URL の種別 (ページを作り直すため。not_found の時は null)
CREATE FUNCTION public.edit_event_comment(p_profile_id uuid, p_comment_id bigint, p_body text)
RETURNS TABLE (result text, event_id bigint, category_slug text)
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
  v_event bigint;
  v_body text;
BEGIN
  IF p_body IS NULL OR btrim(p_body, E' \t\n\r　') = '' OR char_length(p_body) > 300 THEN
    RETURN QUERY SELECT 'invalid_body'::text, NULL::bigint, NULL::text;
    RETURN;
  END IF;
  SELECT c.event_id, c.body INTO v_event, v_body
  FROM public.event_comments c
  WHERE c.id = p_comment_id AND c.profile_id = p_profile_id AND c.deleted_at IS NULL AND c.hidden_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::bigint, NULL::text;
    RETURN;
  END IF;
  IF v_body IS DISTINCT FROM p_body THEN
    UPDATE public.event_comments c SET body = p_body, edited_at = now() WHERE c.id = p_comment_id;
  END IF;
  RETURN QUERY SELECT 'updated'::text, v_event, private.event_category_slug(v_event);
END;
$$;
--> statement-breakpoint

-- 消すのは本人だけ (非表示のコメントも消せる)。行は残し、deleted_at を入れる。
-- 結果: deleted / not_found (無い・本人のでない・もう消した)。event_id と category_slug = 企画と URL の種別 (not_found の時は null)
CREATE FUNCTION public.delete_event_comment(p_profile_id uuid, p_comment_id bigint)
RETURNS TABLE (result text, event_id bigint, category_slug text)
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
  v_event bigint;
BEGIN
  UPDATE public.event_comments c
  SET deleted_at = now()
  WHERE c.id = p_comment_id AND c.profile_id = p_profile_id AND c.deleted_at IS NULL
  RETURNING c.event_id INTO v_event;
  IF FOUND THEN
    RETURN QUERY SELECT 'deleted'::text, v_event, private.event_category_slug(v_event);
  ELSE
    RETURN QUERY SELECT 'not_found'::text, NULL::bigint, NULL::text;
  END IF;
END;
$$;
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- いいね (会員だけ。自分のコメントには押せない)
-- ───────────────────────────────────────────────

-- p_liked = true で付ける、false で外す。押し直しても同じ結果になる。
-- 結果: ok (like_count = 今の件数) / not_found (無い・消された・非表示。外すのは、どの状態でもできる) / own (自分のコメント)
CREATE FUNCTION public.set_event_comment_like(p_profile_id uuid, p_comment_id bigint, p_liked boolean)
RETURNS TABLE (result text, like_count integer)
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
  v_author uuid;
BEGIN
  IF p_liked THEN
    SELECT c.profile_id INTO v_author
    FROM public.event_comments c
    WHERE c.id = p_comment_id AND c.deleted_at IS NULL AND c.hidden_at IS NULL;
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.profiles pr WHERE pr.id = p_profile_id AND pr.withdrawn_at IS NULL AND pr.username IS NOT NULL
    ) THEN
      RETURN QUERY SELECT 'not_found'::text, NULL::integer;
      RETURN;
    END IF;
    IF v_author = p_profile_id THEN
      RETURN QUERY SELECT 'own'::text, NULL::integer;
      RETURN;
    END IF;
    INSERT INTO public.event_comment_likes (comment_id, profile_id)
    VALUES (p_comment_id, p_profile_id)
    ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.event_comment_likes l
    WHERE l.comment_id = p_comment_id AND l.profile_id = p_profile_id;
  END IF;

  RETURN QUERY SELECT 'ok'::text, c.like_count FROM public.event_comments c WHERE c.id = p_comment_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::integer;
  END IF;
END;
$$;
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- 通報 (未ログインでもできる)
-- ───────────────────────────────────────────────

-- 通報した人は、会員なら profiles.id、未ログインなら端末の cookie の乱数 (どちらか一方)。IP などは持たない。
-- 受けるのは、消されていない・非表示でない、本人以外のコメント。同じ人の未処理の通報が既にあれば何もしない。
-- 結果: accepted (新しく入った。Slack で知らせる) / duplicate / not_found。
-- auto_hidden = この通報で、異なる会員 3 人の未処理の通報がそろい、自動で非表示にした
-- event_id = 企画 (not_found の時は null)。category_slug = URL の種別 (自動で非表示にした時だけ。ページを作り直すため)
CREATE FUNCTION public.submit_event_comment_report(
  p_comment_id bigint,
  p_reason_code text,
  p_reporter_profile_id uuid,
  p_reporter_device_id uuid
)
RETURNS TABLE (result text, auto_hidden boolean, event_id bigint, category_slug text)
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
  v_rows integer;
  v_members integer;
  v_event bigint;
BEGIN
  IF (p_reporter_profile_id IS NULL) = (p_reporter_device_id IS NULL) THEN
    RAISE EXCEPTION 'reporter must be a member or a device' USING ERRCODE = '22023';
  END IF;

  -- コメントの行を押さえる (同時の通報で 3 人目を数え漏らさない)
  SELECT c.event_id INTO v_event FROM public.event_comments c
  WHERE c.id = p_comment_id
    AND c.deleted_at IS NULL
    AND c.hidden_at IS NULL
    AND c.profile_id IS DISTINCT FROM p_reporter_profile_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, false, NULL::bigint, NULL::text;
    RETURN;
  END IF;

  INSERT INTO public.event_comment_reports (comment_id, reason_code, reporter_profile_id, reporter_device_id)
  VALUES (p_comment_id, p_reason_code, p_reporter_profile_id, p_reporter_device_id)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN QUERY SELECT 'duplicate'::text, false, v_event, NULL::text;
    RETURN;
  END IF;

  IF p_reporter_profile_id IS NOT NULL THEN
    SELECT count(DISTINCT r.reporter_profile_id)::integer INTO v_members
    FROM public.event_comment_reports r
    WHERE r.comment_id = p_comment_id AND r.status = 'open' AND r.reporter_profile_id IS NOT NULL;
    IF v_members >= 3 THEN
      UPDATE public.event_comments c
      SET hidden_at = now(), hidden_reason = 'auto'
      WHERE c.id = p_comment_id;
      RETURN QUERY SELECT 'accepted'::text, true, v_event, private.event_category_slug(v_event);
      RETURN;
    END IF;
  END IF;

  RETURN QUERY SELECT 'accepted'::text, false, v_event, NULL::text;
END;
$$;
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- 読み取り (anon も呼べる。消した・非表示の本文と書いた人は返さない)
-- ───────────────────────────────────────────────

-- 企画のコメント (返信を除く) の 1 ページ。見えるコメントと、見えない (消した・非表示) が返信の残っているコメント。
-- state: visible / deleted / hidden。visible でない行は、本文・書いた人・いいねの数を返さない。
-- sort: new = 新しい順 / likes = いいねが多い順 (同じ数なら新しい順)。1 回に 50 件まで。
-- total_count = 並べられるコメントの数 (ページに関係なく。「もっと見る (残り N 件)」に使う)。
-- reply_count = 見える返信の数。author_public_profile = 書いた人のプロフィールのページがある (口コミを公開している)
CREATE FUNCTION public.list_event_comments(p_event_id bigint, p_sort text, p_limit integer, p_offset integer)
RETURNS TABLE (
  id bigint,
  state text,
  body text,
  created_at timestamptz,
  edited boolean,
  like_count integer,
  reply_count integer,
  author_name text,
  author_username text,
  author_avatar_key text,
  author_public_profile boolean,
  total_count integer
)
STABLE
SECURITY DEFINER
SET search_path = ''
LANGUAGE sql
AS $$
  WITH top AS (
    SELECT
      c.*,
      (c.deleted_at IS NULL AND c.hidden_at IS NULL) AS visible,
      (
        SELECT count(*)::integer FROM public.event_comments r
        WHERE r.parent_id = c.id AND r.deleted_at IS NULL AND r.hidden_at IS NULL
      ) AS replies
    FROM public.event_comments c
    WHERE c.event_id = p_event_id AND c.parent_id IS NULL
  )
  SELECT
    t.id,
    CASE WHEN t.visible THEN 'visible' WHEN t.deleted_at IS NOT NULL THEN 'deleted' ELSE 'hidden' END,
    CASE WHEN t.visible THEN t.body END,
    t.created_at,
    t.visible AND t.edited_at IS NOT NULL,
    CASE WHEN t.visible THEN t.like_count ELSE 0 END,
    t.replies,
    CASE WHEN t.visible THEN private.event_comment_author_name(p.display_name, p.username, p.withdrawn_at) END,
    CASE WHEN t.visible AND p.withdrawn_at IS NULL THEN p.username END,
    CASE WHEN t.visible AND p.withdrawn_at IS NULL THEN p.avatar_public_key END,
    t.visible AND p.withdrawn_at IS NULL AND p.published_review_count > 0,
    (count(*) OVER ())::integer
  FROM top t
  JOIN public.profiles p ON p.id = t.profile_id
  WHERE t.visible OR t.replies > 0
  ORDER BY
    CASE WHEN p_sort = 'likes' THEN CASE WHEN t.visible THEN t.like_count ELSE 0 END END DESC NULLS LAST,
    t.created_at DESC,
    t.id DESC
  LIMIT least(greatest(coalesce(p_limit, 10), 1), 50)
  OFFSET greatest(coalesce(p_offset, 0), 0);
$$;
--> statement-breakpoint

-- 返信 (見える物だけ) を、返信先ごとに古い順に p_limit_per_parent 件まで (最初の 2 件と「返信をすべて見る」)。
-- 返信先は 1 回に 50 件まで、1 つの返信先から 200 件まで
CREATE FUNCTION public.list_event_comment_replies(p_parent_ids bigint[], p_limit_per_parent integer)
RETURNS TABLE (
  id bigint,
  parent_id bigint,
  body text,
  created_at timestamptz,
  edited boolean,
  like_count integer,
  author_name text,
  author_username text,
  author_avatar_key text,
  author_public_profile boolean
)
STABLE
SECURITY DEFINER
SET search_path = ''
LANGUAGE sql
AS $$
  SELECT
    r.id,
    r.parent_id,
    r.body,
    r.created_at,
    r.edited_at IS NOT NULL,
    r.like_count,
    private.event_comment_author_name(p.display_name, p.username, p.withdrawn_at),
    CASE WHEN p.withdrawn_at IS NULL THEN p.username END,
    CASE WHEN p.withdrawn_at IS NULL THEN p.avatar_public_key END,
    p.withdrawn_at IS NULL AND p.published_review_count > 0
  FROM (
    SELECT c.*, row_number() OVER (PARTITION BY c.parent_id ORDER BY c.created_at, c.id) AS n
    FROM public.event_comments c
    WHERE c.parent_id = ANY (p_parent_ids[1:50])
      AND c.deleted_at IS NULL
      AND c.hidden_at IS NULL
  ) r
  JOIN public.profiles p ON p.id = r.profile_id
  WHERE r.n <= least(greatest(coalesce(p_limit_per_parent, 2), 1), 200)
  ORDER BY r.parent_id, r.created_at, r.id;
$$;
--> statement-breakpoint

-- 企画の見えるコメントと返信の数 (見出しの「N 件」と、PC の右の列のジャンプ)
CREATE FUNCTION public.count_event_comments(p_event_id bigint)
RETURNS integer
STABLE
SECURITY DEFINER
SET search_path = ''
LANGUAGE sql
AS $$
  SELECT count(*)::integer FROM public.event_comments c
  WHERE c.event_id = p_event_id AND c.deleted_at IS NULL AND c.hidden_at IS NULL;
$$;
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- 会員ごとの読み取り (service_role だけ。サーバーが会員を確かめてから呼ぶ)
-- ───────────────────────────────────────────────

-- 企画のページの閲覧者の状態: いいねしたコメントと、自分のコメント (消していない物)。
-- 自分の非表示のコメントだけ本文を返す (「あなたにだけ見えています」。一覧の関数は本文を伏せるため)
CREATE FUNCTION public.get_event_comment_viewer_state(p_profile_id uuid, p_event_id bigint)
RETURNS TABLE (
  comment_id bigint,
  parent_id bigint,
  liked boolean,
  own boolean,
  hidden boolean,
  hidden_body text,
  created_at timestamptz
)
STABLE
SECURITY DEFINER
SET search_path = ''
LANGUAGE sql
AS $$
  SELECT
    c.id,
    c.parent_id,
    EXISTS (SELECT 1 FROM public.event_comment_likes l WHERE l.comment_id = c.id AND l.profile_id = p_profile_id),
    c.profile_id = p_profile_id,
    c.hidden_at IS NOT NULL,
    CASE WHEN c.profile_id = p_profile_id AND c.hidden_at IS NOT NULL THEN c.body END,
    c.created_at
  FROM public.event_comments c
  WHERE c.event_id = p_event_id
    AND c.deleted_at IS NULL
    AND (
      c.profile_id = p_profile_id
      OR EXISTS (SELECT 1 FROM public.event_comment_likes l WHERE l.comment_id = c.id AND l.profile_id = p_profile_id)
    );
$$;
--> statement-breakpoint

-- マイページの「自分のコメント」(新しい順、消していない物)。返信なら返信先の書いた人の名前 (退会していれば null)。
-- 企画のページの URL (/{種別}/{企画の id}) のため、企画の主な種別の slug を返す
CREATE FUNCTION public.list_my_event_comments(p_profile_id uuid, p_limit integer, p_offset integer)
RETURNS TABLE (
  id bigint,
  parent_id bigint,
  body text,
  created_at timestamptz,
  edited boolean,
  hidden boolean,
  like_count integer,
  reply_count integer,
  event_id bigint,
  event_name text,
  event_category_slug text,
  reply_to_name text,
  total_count integer
)
STABLE
SECURITY DEFINER
SET search_path = ''
LANGUAGE sql
AS $$
  SELECT
    c.id,
    c.parent_id,
    c.body,
    c.created_at,
    c.edited_at IS NOT NULL,
    c.hidden_at IS NOT NULL,
    c.like_count,
    (
      SELECT count(*)::integer FROM public.event_comments r
      WHERE r.parent_id = c.id AND r.deleted_at IS NULL AND r.hidden_at IS NULL
    ),
    e.id,
    e.name,
    cat.slug,
    private.event_comment_author_name(pp.display_name, pp.username, pp.withdrawn_at),
    (count(*) OVER ())::integer
  FROM public.event_comments c
  JOIN public.events e ON e.id = c.event_id
  JOIN public.categories cat ON cat.id = e.primary_category_id
  LEFT JOIN public.event_comments parent ON parent.id = c.parent_id
  LEFT JOIN public.profiles pp ON pp.id = parent.profile_id
  WHERE c.profile_id = p_profile_id AND c.deleted_at IS NULL
  ORDER BY c.created_at DESC, c.id DESC
  LIMIT least(greatest(coalesce(p_limit, 10), 1), 50)
  OFFSET greatest(coalesce(p_offset, 0), 0);
$$;
--> statement-breakpoint

-- Slack の通知の文に使う中身 (通報・1 日の上限)。消した・非表示のコメントも読む。書いた人が退会していれば名前は null
CREATE FUNCTION public.get_event_comment_notice(p_comment_id bigint)
RETURNS TABLE (comment_id bigint, author_name text, event_name text, body text, is_reply boolean)
STABLE
SECURITY DEFINER
SET search_path = ''
LANGUAGE sql
AS $$
  SELECT
    c.id,
    private.event_comment_author_name(p.display_name, p.username, p.withdrawn_at),
    e.name,
    c.body,
    c.parent_id IS NOT NULL
  FROM public.event_comments c
  JOIN public.events e ON e.id = c.event_id
  JOIN public.profiles p ON p.id = c.profile_id
  WHERE c.id = p_comment_id;
$$;
--> statement-breakpoint

-- ───────────────────────────────────────────────
-- 関数の実行権限
-- ───────────────────────────────────────────────

REVOKE EXECUTE ON FUNCTION
  public.create_event_comment(uuid, bigint, bigint, text),
  public.edit_event_comment(uuid, bigint, text),
  public.delete_event_comment(uuid, bigint),
  public.set_event_comment_like(uuid, bigint, boolean),
  public.submit_event_comment_report(bigint, text, uuid, uuid),
  public.get_event_comment_viewer_state(uuid, bigint),
  public.list_my_event_comments(uuid, integer, integer),
  public.get_event_comment_notice(bigint),
  public.list_event_comments(bigint, text, integer, integer),
  public.list_event_comment_replies(bigint[], integer),
  public.count_event_comments(bigint)
FROM public, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  public.create_event_comment(uuid, bigint, bigint, text),
  public.edit_event_comment(uuid, bigint, text),
  public.delete_event_comment(uuid, bigint),
  public.set_event_comment_like(uuid, bigint, boolean),
  public.submit_event_comment_report(bigint, text, uuid, uuid),
  public.get_event_comment_viewer_state(uuid, bigint),
  public.list_my_event_comments(uuid, integer, integer),
  public.get_event_comment_notice(bigint),
  public.list_event_comments(bigint, text, integer, integer),
  public.list_event_comment_replies(bigint[], integer),
  public.count_event_comments(bigint)
TO service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  public.list_event_comments(bigint, text, integer, integer),
  public.list_event_comment_replies(bigint[], integer),
  public.count_event_comments(bigint)
TO anon, authenticated;
