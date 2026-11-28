-- 0032: プロフィール画像の通報と、BOSS が外す処理 (one-more-time #172)
--
-- 通報の表 review_reports は 0028 で画像の通報 (target_type = 'profile_image'、target_profile_id、画像向けの 5 つの理由、
-- 処置 image_removed) を受けられる形にしてある。ここでは、通報を受ける関数と、管理アプリの一覧・1 件の取得・処理の関数を足す。
--
-- - 通報は会員を指し、画像は持たない。処理の前に本人が画像を替えた・外した時は、BOSS は今の画像で判断する
-- - 公開サイトには会員の ID を出さないので、通報は口コミの ID から投稿者を引く
-- - 外すと、画像の列を空にして状態を removed にし、外した日時を入れる。外した会員は以後設定できない
--   (0031 の CHECK と、アプリの設定の処理が avatar_removed_at を見る)。保管側・配信側の物は、返したキーでアプリが消す
-- - 権限は口コミの通報と同じ: 通報を受ける関数は service_role だけ (公開サイトのサーバーから呼ぶ)、管理の関数は
--   authenticated に実行させ、中で private.assert_admin() を通す

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION public.submit_profile_image_report(
  p_review_id bigint,
  p_reason_code text,
  p_reporter_profile_id uuid,
  p_reporter_device_id uuid
)
RETURNS text
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
DECLARE
  v_target uuid;
  v_inserted integer;
BEGIN
  IF (p_reporter_profile_id IS NULL) = (p_reporter_device_id IS NULL) THEN
    RAISE EXCEPTION 'reporter must be a member or a device' USING ERRCODE = '22023';
  END IF;

  -- 公開中の口コミの投稿者で、画像が公開中 (他人に見えている) の時だけ受ける。自分の画像は通報できない
  SELECT r."user_id" INTO v_target
  FROM "public"."reviews" r
  JOIN "public"."profiles" p ON p."id" = r."user_id"
  WHERE r."id" = p_review_id
    AND r."status" = 'published'
    AND r."deleted_at" IS NULL
    AND p."avatar_public_key" IS NOT NULL
    AND r."user_id" IS DISTINCT FROM p_reporter_profile_id;
  IF v_target IS NULL THEN
    RETURN 'not_found';
  END IF;

  INSERT INTO "public"."review_reports"
    ("target_type", "target_profile_id", "reason_code", "reporter_profile_id", "reporter_device_id")
  VALUES ('profile_image', v_target, p_reason_code, p_reporter_profile_id, p_reporter_device_id)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  -- 同じ人の未処理の通報が既にあれば duplicate (閲覧者には受け付けたと見せ、Slack には知らせない。0030 と同じ)
  RETURN CASE WHEN v_inserted = 1 THEN 'accepted' ELSE 'duplicate' END;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.submit_profile_image_report(bigint, text, uuid, uuid) FROM public, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.submit_profile_image_report(bigint, text, uuid, uuid) TO service_role;
--> statement-breakpoint

-- 画像の通報の一覧: 未処理の通報がある会員ごと (最初の通報が古い順)。今の画像のキーは公開中の時だけ返す。通報した人は返さない
CREATE FUNCTION public.admin_list_profile_image_reports()
RETURNS TABLE (
  "profile_id" uuid,
  "display_name" text,
  "username" text,
  "avatar_public_key" text,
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
    SELECT rr."target_profile_id", rr."reason_code", count(*)::integer AS "n", min(rr."created_at") AS "first_at"
    FROM "public"."review_reports" rr
    WHERE rr."status" = 'open' AND rr."target_type" = 'profile_image'
    GROUP BY rr."target_profile_id", rr."reason_code"
  ), open_reports AS (
    SELECT b."target_profile_id", sum(b."n")::integer AS "report_count", min(b."first_at") AS "first_reported_at",
           jsonb_object_agg(b."reason_code", b."n") AS "reasons"
    FROM by_reason b
    GROUP BY b."target_profile_id"
  )
  SELECT p."id", p."display_name", p."username", p."avatar_public_key",
         op."report_count", op."first_reported_at", op."reasons"
  FROM open_reports op
  JOIN "public"."profiles" p ON p."id" = op."target_profile_id"
  ORDER BY op."first_reported_at" ASC, p."id" ASC;
END;
$$;
--> statement-breakpoint

-- 画像の通報 1 件 (会員ごと): 今の画像 (公開中の時だけ)・外した日時・未処理の通報。会員がいなければ NULL
CREATE FUNCTION public.admin_get_profile_image_report(p_profile_id uuid)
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
    'profile_id', p."id",
    'display_name', p."display_name",
    'username', p."username",
    'avatar_public_key', p."avatar_public_key",
    'avatar_removed_at', p."avatar_removed_at",
    'open_reports', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', rr."id", 'reason_code', rr."reason_code", 'created_at', rr."created_at")
                       ORDER BY rr."created_at", rr."id")
      FROM "public"."review_reports" rr
      WHERE rr."target_profile_id" = p."id" AND rr."target_type" = 'profile_image' AND rr."status" = 'open'
    ), '[]'::jsonb)
  ) INTO v_result
  FROM "public"."profiles" p
  WHERE p."id" = p_profile_id;
  RETURN v_result;
END;
$$;
--> statement-breakpoint

-- 画像の通報を処理する。p_outcome は remove (画像を外し、以後の設定を止める) か dismiss (問題なしで閉じる)。
-- 渡した未処理の通報だけを閉じる (処理の後に届いた通報は残す)。p_seen_key は BOSS が画面で見た画像のキー
-- (公開中の画像が無かった時は NULL)。今の画像のキーと違えば (見た後に本人が替えた・外した・審査中の画像がある)
-- 何も書かずに superseded を返す。BOSS が見ていない画像を外さないため。渡した通報がもう未処理でない時も superseded。
-- 返す値: { "result": "removed" | "dismissed" | "superseded", "removed_key": 外す前の画像のキー (無ければ null) }
CREATE FUNCTION public.admin_handle_profile_image_reports(
  p_profile_id uuid,
  p_report_ids bigint[],
  p_outcome text,
  p_seen_key text
)
RETURNS jsonb
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
DECLARE
  v_key text;
BEGIN
  PERFORM private.assert_admin();
  IF p_outcome IS NULL OR p_outcome NOT IN ('remove', 'dismiss') THEN
    RAISE EXCEPTION 'outcome must be remove or dismiss' USING ERRCODE = '22023';
  END IF;

  -- 会員の行を押さえる (本人の画像の差し替え・審査の結果の書き込みと順番にする)
  SELECT p."avatar_key" INTO v_key
  FROM "public"."profiles" p WHERE p."id" = p_profile_id
  FOR UPDATE;
  IF NOT FOUND OR v_key IS DISTINCT FROM p_seen_key THEN
    RETURN jsonb_build_object('result', 'superseded', 'removed_key', NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "public"."review_reports"
    WHERE "id" = ANY (p_report_ids) AND "target_profile_id" = p_profile_id
      AND "target_type" = 'profile_image' AND "status" = 'open'
  ) THEN
    RETURN jsonb_build_object('result', 'superseded', 'removed_key', NULL);
  END IF;

  IF p_outcome = 'remove' THEN
    UPDATE "public"."profiles"
    SET "avatar_key" = NULL, "avatar_status" = 'removed', "avatar_reason_code" = NULL,
        "avatar_removed_at" = coalesce("avatar_removed_at", now())
    WHERE "id" = p_profile_id;
  ELSE
    v_key := NULL;
  END IF;

  UPDATE "public"."review_reports"
  SET "status" = 'handled',
      "actions" = ARRAY[CASE WHEN p_outcome = 'remove' THEN 'image_removed' ELSE 'dismissed' END],
      "handled_at" = now(), "handled_by" = (SELECT auth.uid())
  WHERE "id" = ANY (p_report_ids) AND "target_profile_id" = p_profile_id
    AND "target_type" = 'profile_image' AND "status" = 'open';

  RETURN jsonb_build_object(
    'result', CASE WHEN p_outcome = 'remove' THEN 'removed' ELSE 'dismissed' END,
    'removed_key', v_key
  );
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.admin_list_profile_image_reports() FROM public, anon, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.admin_list_profile_image_reports() TO authenticated;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.admin_get_profile_image_report(uuid) FROM public, anon, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.admin_get_profile_image_report(uuid) TO authenticated;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.admin_handle_profile_image_reports(uuid, bigint[], text, text) FROM public, anon, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.admin_handle_profile_image_reports(uuid, bigint[], text, text) TO authenticated;
