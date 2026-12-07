import fs from 'fs';
import path from 'path';

import { EDITORIAL_AUTHOR } from '@/lib/metadata';

const FRONTEND_ROOT = path.join(process.cwd(), 'apps', 'frontend');

/**
 * モノレポルートを検出
 *
 * Next.jsの実行コンテキストに応じて、モノレポルートを適切に解決します。
 * - process.cwd() が apps/frontend の場合: ../../ がモノレポルート
 * - process.cwd() がモノレポルートの場合: そのまま使用
 */
function getMonorepoRoot(): string {
  const cwd = process.cwd();

  // process.cwd() が apps/frontend の場合（通常のNext.js実行時）
  if (cwd.endsWith(path.join('apps', 'frontend'))) {
    return path.join(cwd, '..', '..');
  }

  // process.cwd() がモノレポルートの場合（ビルド時など）
  return cwd;
}

/** apps/frontend からの相対パスを、起動した場所 (apps/frontend かモノレポのルート) によらず解決する */
export function resolvePathRelativeToFrontend(relativePath: string): string | null {
  const MONOREPO_ROOT = getMonorepoRoot();

  const candidates = [
    path.join(FRONTEND_ROOT, relativePath),
    path.join(process.cwd(), relativePath),
    path.join(MONOREPO_ROOT, relativePath),  // モノレポルートからの参照を追加
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * 記事インデックスの型定義
 *
 * 実体は `./article-types` (client-safe). `fs` を持たない別ファイルに切り出すことで、
 * Client Component (例: PaginatedArticleGrid → ArticleCard) が型を import しても
 * ブラウザ bundle に `fs` が漏れないようにしている。
 */
import type { ArticleIndex, ArticleIndexItem } from './article-types';
export type { ArticleIndex, ArticleIndexItem };

/**
 * 記事インデックスJSONを読み込む（同一プロセスでメモ化）
 *
 * SSG ビルド時 generateStaticParams / generateMetadata / 各ページ render から
 * 多数回呼ばれるため、ファイル I/O + JSON.parse は 1 回に絞る
 *
 * Note: Turbopackの静的解析警告を回避するため、固定パスを使用
 *
 * Dev caveat: `next dev` で Fast Refresh の cycle を跨いでもこの module-level
 * シングルトンは Node プロセス寿命の間生き残る。記事の MDX を足したら、
 * dev サーバを再起動して反映させること (`pnpm dev` は起動の前に `article-index.json` を作り直す。
 * このファイルはコミットしない派生物)。
 */
let cachedIndex: ArticleIndex | null = null;

export function getArticleIndex(): ArticleIndex {
  if (cachedIndex) return cachedIndex;

  const MONOREPO_ROOT = getMonorepoRoot();
  const indexPath = path.join(
    MONOREPO_ROOT,
    'apps',
    'frontend',
    'lib',
    'mdx',
    'article-index.json'
  );

  if (!fs.existsSync(indexPath)) {
    throw new Error(
      `article-index.json not found at ${indexPath}. It is not committed; run \`pnpm --filter frontend-nextjs-headless-cms generate:article-index\` (build / dev / type-check run it first).`
    );
  }

  const indexData = fs.readFileSync(indexPath, 'utf-8');
  const parsed = JSON.parse(indexData) as ArticleIndex;
  // 署名は MDX の author (AI ライターの既定値) ではなく、表示用の編集部の名前に揃える。
  // カード・記事詳細・metadata はここを通る (OG 画像は索引の JSON を直接読むので、そちらで揃えている)
  cachedIndex = {
    ...parsed,
    articles: parsed.articles.map((article) => ({ ...article, author: EDITORIAL_AUTHOR })),
  };
  return cachedIndex;
}

/**
 * 全記事のメタデータを取得（インデックスベース）
 *
 * @param limit 取得件数上限（オプション）
 * @param offset 開始位置（ページネーション用）
 * @returns 記事メタデータ配列
 */
export function getAllArticles(limit?: number, offset = 0): ArticleIndexItem[] {
  const index = getArticleIndex();
  const articles = index.articles;

  if (limit) {
    return articles.slice(offset, offset + limit);
  }

  return articles.slice(offset);
}

/**
 * カテゴリで記事をフィルタリング
 */
export function getArticlesByCategory(category: string): ArticleIndexItem[] {
  const index = getArticleIndex();
  return index.articles.filter(article => article.categories.includes(category));
}

/**
 * タグで記事をフィルタリング
 */
export function getArticlesByTag(tag: string): ArticleIndexItem[] {
  const index = getArticleIndex();
  return index.articles.filter(article => article.tags.includes(tag));
}

/**
 * 全カテゴリを取得
 */
export function getAllCategories(): string[] {
  const index = getArticleIndex();
  const categories = index.articles.flatMap(article => article.categories);
  return Array.from(new Set(categories)).sort();
}

/**
 * 全タグを取得
 */
export function getAllTags(): string[] {
  const index = getArticleIndex();
  const tags = index.articles.flatMap(article => article.tags);
  return Array.from(new Set(tags)).sort();
}

/**
 * slugで記事を検索
 */
export function getArticleBySlug(slug: string): ArticleIndexItem | null {
  const index = getArticleIndex();
  return index.articles.find(article => article.slug === slug) || null;
}

/**
 * 最新記事を取得
 */
export function getLatestArticles(limit = 10): ArticleIndexItem[] {
  const index = getArticleIndex();
  return index.articles.slice(0, limit);
}

/**
 * 記事のURLパスを生成 (実体は client-safe な `./article-url` に切り出し済み)
 */
export { getArticleUrl } from './article-url';

/**
 * 同じ作品 (`work_slug`) または共通カテゴリを持つ記事を抽出する。
 * RelatedArticles のフィルタを呼び出し側ではなくデータ層に寄せる。
 *
 * Identity: `slug` は work / event_type の path 配下でのみ一意なので、
 * 異なる作品が同じ slug を持つケースを誤って除外しないよう、グローバル一意な
 * `filePath` で自分自身を判定する。
 */
export function getRelatedArticles(
  current: ArticleIndexItem,
  limit = 3
): ArticleIndexItem[] {
  const index = getArticleIndex();
  const currentCategories = new Set(current.categories);
  const out: ArticleIndexItem[] = [];

  for (const a of index.articles) {
    if (out.length >= limit) break;
    if (a.filePath === current.filePath) continue;
    const matchesWork = current.work_slug != null && a.work_slug === current.work_slug;
    const matchesCategory = a.categories.some((c) => currentCategories.has(c));
    if (matchesWork || matchesCategory) out.push(a);
  }
  return out;
}

// 記事の MDX は apps/frontend の外 (apps/ai-writer/content) にある。読む場所を変えたら、Vercel の
// Ignored Build Step の必須パス (scripts/vercel-ignore-build.sh の FRONTEND_PATHS。frontend の Preview を作るかの判定) も直す
export function readArticleContentFile(filePath: string): string {
  const resolvedPath = resolvePathRelativeToFrontend(filePath);

  if (!resolvedPath) {
    throw new Error(`Article file not found for path: ${filePath}`);
  }

  return fs.readFileSync(resolvedPath, 'utf-8');
}
