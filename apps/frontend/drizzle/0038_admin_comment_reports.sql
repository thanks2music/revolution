-- 0038: 企画のコメントの通報を、管理アプリで BOSS が処理する
--
-- 0037 のコメントは、会員 3 人の未処理の通報で自動で非表示になる。ここでは、管理アプリの一覧・1 件の取得・処理の関数と、
-- 通報した時の本文を残す列を足す。
--
-- - 通報を受けている間も、本人はコメントを直せる (2026-12-14 BOSS 決定)。BOSS は通報の時の本文で判断するので、
--   通報ごとに本文を写して残す (body_at_report)。0037 の通報の行は、今の本文で埋める
-- - 処理は 4 つ。公開中のコメントは hide (BOSS が非表示にする) か dismiss (問題なし)。自動で非表示になったコメントは
--   restore (公開に戻す) か keep_hidden (非表示のまま。理由を boss にして、BOSS が確かめた印にする)
-- - どれも、画面で見た未処理の通報だけを閉じる。閉じた通報は自動の非表示に数えないので、戻した後にまた会員 3 人が
--   通報すると、もう一度自動で非表示になる (2026-12-14 BOSS 決定)
-- - 本人が消したコメントは一覧に出さない (2026-12-14 BOSS 決定)。通報の行は残る
-- - 権限は口コミ・画像の通報と同じ: 管理の関数は authenticated に実行させ、中で private.assert_admin() を通す

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

--> statement-breakpoint
ALTER TABLE "event_comment_reports" ADD COLUMN "body_at_report" text;
--> statement-breakpoint
UPDATE "event_comment_reports" r SET "body_at_report" = c."body"
FROM "event_comments" c WHERE c."id" = r."comment_id";
--> statement-breakpoint
ALTER TABLE "event_comment_reports" ALTER COLUMN "body_at_report" SET NOT NULL;
--> statement-breakpoint

-- 0037 の通報を受ける関数を、通報の時の本文を残す形に置き換える (引数と結果は同じ。実行の権限は引き継がれる)
CREATE OR REPLACE FUNCTION public.submit_event_comment_report(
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
  v_body text;
BEGIN
  IF (p_reporter_profile_id IS NULL) = (p_reporter_device_id IS NULL) THEN
    RAISE EXCEPTION 'reporter must be a member or a device' USING ERRCODE = '22023';
  END IF;

  -- コメントの行を押さえる (同時の通報で 3 人目を数え漏らさない。本人の編集とも順番にする)
  SELECT c.event_id, c.body INTO v_event, v_body FROM public.event_comments c
  WHERE c.id = p_comment_id
    AND c.deleted_at IS NULL
    AND c.hidden_at IS NULL
    AND c.profile_id IS DISTINCT FROM p_reporter_profile_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, false, NULL::bigint, NULL::text;
    RETURN;
  END IF;

  INSERT INTO public.event_comment_reports (comment_id, reason_code, reporter_profile_id, reporter_device_id, body_at_report)
  VALUES (p_comment_id, p_reason_code, p_reporter_profile_id, p_reporter_device_id, v_body)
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

-- コメントの通報の一覧: 未処理の通報がある、消されていないコメントごと (最初の通報が古い順)。通報した人は返さない。
-- hidden_reason = 非表示の理由 (auto = 会員 3 人の通報で自動、boss = BOSS。公開中は null)。is_reply = 返信か
CREATE FUNCTION public.admin_list_event_comment_reports()
RETURNS TABLE (
  "comment_id" bigint,
  "event_name" text,
  "author_name" text,
  "is_reply" boolean,
  "hidden_reason" text,
  "report_count" integer,
  "first_reported_at" timestamptz,
  "reasons" jsonb
)
STABLE
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM private.assert_admin();
  RETURN QUERY
  WITH by_reason AS (
    SELECT r."comment_id", r."reason_code", count(*)::integer AS "n", min(r."created_at") AS "first_at"
    FROM "public"."event_comment_reports" r
    WHERE r."status" = 'open'
    GROUP BY r."comment_id", r."reason_code"
  ), open_reports AS (
    SELECT b."comment_id", sum(b."n")::integer AS "report_count", min(b."first_at") AS "first_reported_at",
           jsonb_object_agg(b."reason_code", b."n") AS "reasons"
    FROM by_reason b
    GROUP BY b."comment_id"
  )
  SELECT c."id", e."name",
         private.event_comment_author_name(p."display_name", p."username", p."withdrawn_at"),
         c."parent_id" IS NOT NULL, c."hidden_reason",
         op."report_count", op."first_reported_at", op."reasons"
  FROM open_reports op
  JOIN "public"."event_comments" c ON c."id" = op."comment_id"
  JOIN "public"."events" e ON e."id" = c."event_id"
  JOIN "public"."profiles" p ON p."id" = c."profile_id"
  WHERE c."deleted_at" IS NULL
  ORDER BY op."first_reported_at" ASC, c."id" ASC;
END;
$$;
--> statement-breakpoint

-- コメントの通報 1 件: 今の本文と状態・企画・書いた人・見えている返信の数・未処理の通報 (通報の時の本文つき)。
-- コメントが無ければ NULL。消されたコメントも返す (deleted_at。画面は「本人が消しました」と出す)
CREATE FUNCTION public.admin_get_event_comment_report(p_comment_id bigint)
RETURNS jsonb
STABLE
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM private.assert_admin();
  SELECT jsonb_build_object(
    'comment_id', c."id",
    'event_id', e."id",
    'event_name', e."name",
    'category_slug', private.event_category_slug(e."id"),
    'author_name', private.event_comment_author_name(p."display_name", p."username", p."withdrawn_at"),
    'is_reply', c."parent_id" IS NOT NULL,
    'body', c."body",
    'created_at', c."created_at",
    'edited_at', c."edited_at",
    'deleted_at', c."deleted_at",
    'hidden_at', c."hidden_at",
    'hidden_reason', c."hidden_reason",
    'visible_reply_count', (
      SELECT count(*)::integer FROM "public"."event_comments" rp
      WHERE rp."parent_id" = c."id" AND rp."deleted_at" IS NULL AND rp."hidden_at" IS NULL
    ),
    'open_reports', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', r."id", 'reason_code', r."reason_code", 'created_at', r."created_at",
               'body_at_report', r."body_at_report")
             ORDER BY r."created_at", r."id")
      FROM "public"."event_comment_reports" r
      WHERE r."comment_id" = c."id" AND r."status" = 'open'
    ), '[]'::jsonb)
  ) INTO v_result
  FROM "public"."event_comments" c
  JOIN "public"."events" e ON e."id" = c."event_id"
  JOIN "public"."profiles" p ON p."id" = c."profile_id"
  WHERE c."id" = p_comment_id;
  RETURN v_result;
END;
$$;
--> statement-breakpoint

-- コメントの通報を処理する。p_outcome は、公開中のコメントなら hide / dismiss、非表示のコメントなら restore / keep_hidden。
-- 画面で見た最後の通報 (p_last_report_id) までの未処理の通報だけを閉じ、見た後に届いた通報は残す。通報の受付も
-- この関数もコメントの行を押さえてから書くので、通報の id はそのコメントに届いた順に増える。ID を並べて渡さないのは、
-- 未ログインの通報は何件でも付くため (件数で渡せなくなると、BOSS が処理できなくなる)。p_seen_edited_at は BOSS が画面で見た時の編集の日時
-- (編集されていなければ NULL)。次の時は何も書かずに superseded を返す: コメントが無い・消された、今の状態と処理が
-- 合わない (見た後に自動で非表示になった・ほかの画面で処理した)、見た後に本人が直した、閉じる通報が 1 件も無い。
-- 返す値: { "result": "hidden" | "dismissed" | "restored" | "kept_hidden" | "superseded" }
CREATE FUNCTION public.admin_handle_event_comment_reports(
  p_comment_id bigint,
  p_last_report_id bigint,
  p_outcome text,
  p_seen_edited_at timestamptz
)
RETURNS jsonb
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
DECLARE
  v_hidden_at timestamptz;
  v_edited_at timestamptz;
  v_closed integer;
BEGIN
  PERFORM private.assert_admin();
  IF p_outcome IS NULL OR p_outcome NOT IN ('hide', 'dismiss', 'restore', 'keep_hidden') THEN
    RAISE EXCEPTION 'outcome must be hide, dismiss, restore or keep_hidden' USING ERRCODE = '22023';
  END IF;

  -- コメントの行を押さえる (本人の編集・削除、通報による自動の非表示と順番にする)
  SELECT c."hidden_at", c."edited_at" INTO v_hidden_at, v_edited_at
  FROM "public"."event_comments" c
  WHERE c."id" = p_comment_id AND c."deleted_at" IS NULL
  FOR UPDATE;
  IF NOT FOUND
     OR (p_outcome IN ('hide', 'dismiss') AND v_hidden_at IS NOT NULL)
     OR (p_outcome IN ('restore', 'keep_hidden') AND v_hidden_at IS NULL)
     OR v_edited_at IS DISTINCT FROM p_seen_edited_at THEN
    RETURN jsonb_build_object('result', 'superseded');
  END IF;

  UPDATE "public"."event_comment_reports"
  SET "status" = 'handled', "handled_at" = now(), "handled_by" = (SELECT auth.uid())
  WHERE "comment_id" = p_comment_id AND "status" = 'open' AND "id" <= p_last_report_id;
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  IF v_closed = 0 THEN
    RETURN jsonb_build_object('result', 'superseded');
  END IF;

  IF p_outcome = 'hide' OR p_outcome = 'keep_hidden' THEN
    UPDATE "public"."event_comments"
    SET "hidden_at" = coalesce("hidden_at", now()), "hidden_reason" = 'boss'
    WHERE "id" = p_comment_id;
  ELSIF p_outcome = 'restore' THEN
    UPDATE "public"."event_comments"
    SET "hidden_at" = NULL, "hidden_reason" = NULL
    WHERE "id" = p_comment_id;
  END IF;

  RETURN jsonb_build_object('result', CASE p_outcome
    WHEN 'hide' THEN 'hidden'
    WHEN 'dismiss' THEN 'dismissed'
    WHEN 'restore' THEN 'restored'
    ELSE 'kept_hidden'
  END);
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION
  public.admin_list_event_comment_reports(),
  public.admin_get_event_comment_report(bigint),
  public.admin_handle_event_comment_reports(bigint, bigint, text, timestamptz)
FROM public, anon, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  public.admin_list_event_comment_reports(),
  public.admin_get_event_comment_report(bigint),
  public.admin_handle_event_comment_reports(bigint, bigint, text, timestamptz)
TO authenticated;
