-- 0037: お問い合わせとご要望・不具合の報告 (one-more-time #288)
--
-- /contact と /feedback で送られた内容を 1 つの表に残す (kind で分ける)。ログインしていなくても送れる。
--
-- - 書き込みは公開サイトのサーバーだけ。anon / authenticated には表も関数も渡さない。サーバーが service role で
--   submit_site_message を呼ぶ (未ログインの送信を受けるため anon に INSERT を与えると、サーバーを通らない書き込みを
--   止められない。0028 の通報と同じ形)
-- - 同じ送り手からの送信は、フォームごとに 1 時間に 5 件まで (ご要望を送り切っても、お問い合わせは送れるように)。送り手は IP アドレスの HMAC (ip_hash、鍵はサーバーの env) で数え、
--   IP アドレスそのものは持たない。同じ ip_hash の送信が重なっても数え漏らさないよう、advisory lock で順に通す
-- - 管理画面の一覧は作らない。新しく入った物はサーバーが Slack で知らせる

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint
CREATE TABLE "public"."site_messages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "site_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"category" text NOT NULL,
	"email" text,
	"url" text,
	"body" text NOT NULL,
	"profile_id" uuid,
	"user_agent" text,
	"ip_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_messages_kind_chk" CHECK ("site_messages"."kind" IN ('contact', 'feedback')),
	CONSTRAINT "site_messages_category_chk" CHECK (("site_messages"."kind" = 'contact' AND "site_messages"."category" IN ('listing', 'review', 'privacy', 'account', 'press', 'other')) OR ("site_messages"."kind" = 'feedback' AND "site_messages"."category" IN ('feature', 'bug', 'event_request', 'correction'))),
	CONSTRAINT "site_messages_email_chk" CHECK (("site_messages"."kind" = 'feedback' OR "site_messages"."email" IS NOT NULL) AND ("site_messages"."email" IS NULL OR char_length("site_messages"."email") BETWEEN 3 AND 254)),
	CONSTRAINT "site_messages_url_chk" CHECK (("site_messages"."url" IS NULL OR (char_length("site_messages"."url") <= 2000 AND "site_messages"."url" ~* '^https?://')) AND ("site_messages"."kind" <> 'feedback' OR "site_messages"."category" <> 'event_request' OR "site_messages"."url" IS NOT NULL)),
	CONSTRAINT "site_messages_body_chk" CHECK (char_length("site_messages"."body") BETWEEN 1 AND 2000),
	CONSTRAINT "site_messages_user_agent_chk" CHECK ("site_messages"."user_agent" IS NULL OR ("site_messages"."kind" = 'feedback' AND "site_messages"."category" = 'bug' AND char_length("site_messages"."user_agent") <= 500)),
	CONSTRAINT "site_messages_ip_hash_chk" CHECK ("site_messages"."ip_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "public"."site_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."site_messages" ADD CONSTRAINT "site_messages_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_messages_ip_hash_created_at_idx" ON "public"."site_messages" USING btree ("ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "site_messages_profile_idx" ON "public"."site_messages" USING btree ("profile_id");
--> statement-breakpoint

-- 読み書きは関数だけ (RLS を有効にし、policy は置かない)
REVOKE ALL ON TABLE "public"."site_messages" FROM anon, authenticated, service_role;
--> statement-breakpoint
REVOKE ALL ON SEQUENCE "public"."site_messages_id_seq" FROM anon, authenticated, service_role;
--> statement-breakpoint

-- 送られた内容を残す。公開サイトのサーバーが service role で呼ぶ。値の形は表の CHECK が確かめる。
-- 同じフォームで同じ ip_hash の送信が直近 1 時間に 5 件あれば、残さずに rate_limited を返す
CREATE OR REPLACE FUNCTION public.submit_site_message(
  p_kind text,
  p_category text,
  p_email text,
  p_url text,
  p_body text,
  p_profile_id uuid,
  p_user_agent text,
  p_ip_hash text
)
RETURNS text
SECURITY DEFINER
SET search_path = ''
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_ip_hash IS NULL THEN
    RAISE EXCEPTION 'ip_hash is required' USING ERRCODE = '22023';
  END IF;

  -- 同じ送り手の送信を順に通す (数えてから入れるまでの間に、別の送信が割り込まないように)
  PERFORM pg_advisory_xact_lock(hashtextextended('site_messages:' || p_kind || ':' || p_ip_hash, 0));

  IF (
    SELECT count(*) FROM public.site_messages
    WHERE ip_hash = p_ip_hash AND kind = p_kind AND created_at > now() - interval '1 hour'
  ) >= 5 THEN
    RETURN 'rate_limited';
  END IF;

  INSERT INTO public.site_messages (kind, category, email, url, body, profile_id, user_agent, ip_hash)
  VALUES (p_kind, p_category, p_email, p_url, p_body, p_profile_id, p_user_agent, p_ip_hash);

  RETURN 'accepted';
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.submit_site_message(text, text, text, text, text, uuid, text, text) FROM public, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.submit_site_message(text, text, text, text, text, uuid, text, text) TO service_role;
