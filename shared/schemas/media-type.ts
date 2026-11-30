import { z } from 'zod';

/**
 * Schema-SDD 真実源: 作品の媒体 (メディアタイプ) の値。
 *
 * 抽出 (`extraction-response.ts`) と記事の frontmatter (`mdx-frontmatter.ts`)、DB の `titles.media`
 * (`db/titles.ts`) が同じ値を使う。`extraction-response.ts` は `mdx-frontmatter.ts` を import するので、
 * 循環しないよう、値の定義はこのファイルに置く。
 *
 * 値を足す時は revolution が先、templates の YAML (抽出のプロンプト・ラベル) が後。DB の CHECK も
 * migration で足す (`TITLE_MEDIA_VALUES`)。
 */
export const MediaTypeEnum = z.enum([
  'anime',
  'anime_movie',
  'manga',
  'game',
  'vtuber',
  'youtuber',
  'idol',
  'utaite',
  'voice_actor',
  'vocaloid',
  'character',
  'movie',
  'drama',
  'tokusatsu',
  // 2026-11-30 追加 (作品の媒体を集まりで持つ。one-more-time #371)
  'musician',
  'sports',
  'novel',
  'stage',
  'picture_book',
  'art',
  'comedian',
  'tv_program',
  'other',
]);

export type MediaType = z.infer<typeof MediaTypeEnum>;

/**
 * 作品 (`titles.media`) に貯める媒体の値。`other` (判断できない) は作品の媒体として意味を持たないので除く。
 * DB の CHECK 制約 (`db/titles.ts`) と二段防御。
 */
export const TitleMediaEnum = MediaTypeEnum.exclude(['other']);

export type TitleMedia = z.infer<typeof TitleMediaEnum>;

export const TITLE_MEDIA_VALUES = TitleMediaEnum.options;

/** 1 つの作品の媒体の集まり (重複なし、1 つ以上) */
export const TitleMediaListSchema = z.array(TitleMediaEnum).min(1);
