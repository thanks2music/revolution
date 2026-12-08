import fs from 'fs';
import path from 'path';
import { cache } from 'react';
import { z } from 'zod';

import { resolvePathRelativeToFrontend } from '@/lib/mdx/articles';
import { fillSiteName } from '@/lib/mdx/site-name';
import { parseFrontmatter } from '@/lib/mdx/utils';
import { siteConfig } from '@/lib/metadata';
import { UPDATE_TYPES, type UpdateSummary, type UpdateType } from '@/lib/updates/types';

/**
 * アップデート情報 (`/updates`)。正本は `content/updates/<slug>.mdx` で、ファイル名が URL の slug になる。
 * frontmatter が欠けている・形が違う時は throw して、ビルドを止める。
 */

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const FrontmatterSchema = z.object({
  title: z.string().min(1),
  /** 一覧に出す本文の冒頭。ページの説明 (description) にも使う */
  summary: z.string().min(1),
  /** 公開日 (YYYY-MM-DD)。一覧はこの新しい順 */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    // 2026-13-01 や 2026-02-31 のような、実在しない日を止める (サイトマップの日付が壊れるため)
    .refine(d => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d, {
      message: '実在する日付で書く',
    }),
  type: z.enum(Object.keys(UPDATE_TYPES) as [UpdateType, ...UpdateType[]]),
});

export type UpdatePost = UpdateSummary & { body: string };

/** MDX の文面を、frontmatter と本文に分ける (Layer 1、純粋関数) */
export function parseUpdatePost(slug: string, raw: string, siteName: string): UpdatePost {
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(`アップデート情報のファイル名は英小文字・数字・ハイフンで書く: ${slug}`);
  }
  const { metadata, content } = parseFrontmatter(fillSiteName(raw, siteName));
  return { slug, ...FrontmatterSchema.parse(metadata), body: content.trim() };
}

/** 新しい順。同じ日は slug の逆順にして、並びを決める */
export function sortUpdates<T extends Pick<UpdateSummary, 'date' | 'slug'>>(
  posts: readonly T[]
): T[] {
  return [...posts].sort((a, b) => b.date.localeCompare(a.date) || b.slug.localeCompare(a.slug));
}

/**
 * すべての記事を新しい順に読む。ページは静的に作るので、読むのはビルドの時だけ。
 * 詳細ページは generateMetadata と本体の両方から読むので、1 回の描画の中では cache で 1 回にする
 */
export const loadUpdates = cache((): UpdatePost[] => {
  const dir = resolvePathRelativeToFrontend(path.join('content', 'updates'));
  if (!dir) throw new Error('content/updates が見つかりません');
  const posts = fs
    .readdirSync(dir)
    .filter(file => !file.startsWith('.'))
    .map(file => {
      // 拡張子の間違い (.md・.MDX) で記事が黙って消えないよう、.mdx 以外はビルドを止める
      if (!file.endsWith('.mdx')) throw new Error(`content/updates は .mdx だけを置く: ${file}`);
      return parseUpdatePost(
        path.basename(file, '.mdx'),
        fs.readFileSync(path.join(dir, file), 'utf8'),
        siteConfig.name
      );
    });
  return sortUpdates(posts);
});

/** slug の記事。無ければ undefined */
export function loadUpdate(slug: string): UpdatePost | undefined {
  return loadUpdates().find(post => post.slug === slug);
}
