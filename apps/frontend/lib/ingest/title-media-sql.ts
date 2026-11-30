import { type SQL, sql } from 'drizzle-orm';

/**
 * 作品の媒体 (titles.media) の和集合を作る SQL (2026-11-30)。
 *
 * 前からある値の順を保ち、足す値のうち無い物を後ろに足す (表示の順が取り込みのたびに入れ替わらないように)。
 * seed (手書きの media が無い作品) と取り込み (記事の title_media) の両方が使う。
 */
export function unionMedia(current: SQL, added: SQL): SQL {
  return sql`ARRAY(SELECT m FROM unnest(${current} || ${added}) WITH ORDINALITY AS t(m, i) GROUP BY m ORDER BY min(i))`;
}
