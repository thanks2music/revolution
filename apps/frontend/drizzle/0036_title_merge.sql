-- 0036: 作品を親の作品にまとめる関数 merge_title (シリーズは親の slug、one-more-time #371)
--
-- 続編・シーズン・劇場版・外伝・2.5 次元舞台は親の作品の slug にそろえる (2026-12-02 BOSS 決定)。
-- 辞書で子の作品を親の別名にした時、DB に親と子の行が両方あれば、seed:masters が子の行を親にまとめる。
--
-- - 子の行の企画の結び付き (event_titles) と別名 (title_aliases) を親へ移し、媒体を親に足し (親の媒体を
--   固定していない時だけ)、子の行を消す。同じ企画が親にも結ばれていれば、子の結び付きは消す
-- - 取り込み専用のロール ingest_writer (0034) には DELETE を持たせない方針のまま、この関数の実行だけを渡す
--   (SECURITY DEFINER。所有者の権限で動く。search_path を空にして、名前はすべて schema 付きで書く)
-- - どの子をどの親にまとめるかは seed が決める (子の行の作品名が親の作品名・別名と同じ時だけ。planTitleRenames)
-- - 子か親の行が無ければ何もせずに false を返す (再実行しても同じ結果になる)

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint
CREATE FUNCTION public.merge_title(p_from_slug text, p_into_slug text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_from_id bigint;
  v_into_id bigint;
BEGIN
  IF p_from_slug = p_into_slug THEN
    RAISE EXCEPTION 'merge_title: the same slug was given twice (%)', p_from_slug;
  END IF;

  SELECT id INTO v_from_id FROM public.titles WHERE slug = p_from_slug FOR UPDATE;
  SELECT id INTO v_into_id FROM public.titles WHERE slug = p_into_slug FOR UPDATE;
  IF v_from_id IS NULL OR v_into_id IS NULL THEN
    RETURN false;
  END IF;

  DELETE FROM public.event_titles c
  WHERE c.title_id = v_from_id
    AND EXISTS (SELECT 1 FROM public.event_titles p WHERE p.event_id = c.event_id AND p.title_id = v_into_id);
  UPDATE public.event_titles SET title_id = v_into_id WHERE title_id = v_from_id;
  UPDATE public.title_aliases SET title_id = v_into_id WHERE title_id = v_from_id;

  -- 和集合の順は lib/ingest/title-media-sql.ts の unionMedia と同じ (前からある値の順を保つ)
  UPDATE public.titles i
  SET media = ARRAY(SELECT m FROM unnest(i.media || f.media) WITH ORDINALITY AS t(m, n) GROUP BY m ORDER BY min(n))
  FROM public.titles f
  WHERE i.id = v_into_id AND f.id = v_from_id AND NOT i.media_locked;

  DELETE FROM public.titles WHERE id = v_from_id;
  RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.merge_title(text, text) FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.merge_title(text, text) TO ingest_writer;
