import fs from 'fs';
import path from 'path';

import { loadUpdates, parseUpdatePost, sortUpdates } from '@/lib/updates/posts';
import { SITE_PAGES } from '@/lib/site-pages';

// lib/env は読み込みの時にサーバーの env をすべて検査する。CI には env が無いので、サイトの情報だけを置き換える
jest.mock('@/lib/env', () => ({
  env: {
    NEXT_PUBLIC_SITE_NAME: 'テストサイト名',
    NEXT_PUBLIC_SITE_DESCRIPTION: 'テスト説明',
    NEXT_PUBLIC_SITE_URL: 'https://example.com',
  },
}));

const RAW = `---
title: {{SITE_NAME}}に新しい機能
summary: 冒頭の文
date: 2026-12-08
type: feature
---

本文です。{{SITE_NAME}}をよろしく。
`;

describe('parseUpdatePost', () => {
  it('frontmatter と本文に分け、サイト名を差し込む', () => {
    const post = parseUpdatePost('new-feature', RAW, 'サイト');
    expect(post).toEqual({
      slug: 'new-feature',
      title: 'サイトに新しい機能',
      summary: '冒頭の文',
      date: '2026-12-08',
      type: 'feature',
      body: '本文です。サイトをよろしく。',
    });
  });

  it('サイト名の $ を置換の記号として読まない', () => {
    expect(parseUpdatePost('a', RAW, '$&サイト').title).toBe('$&サイトに新しい機能');
  });

  it('知らない種類・日付の形・slug の形が違う時は throw する (ビルドで止める)', () => {
    expect(() => parseUpdatePost('a', RAW.replace('type: feature', 'type: news'), 'x')).toThrow();
    expect(() => parseUpdatePost('a', RAW.replace('2026-12-08', '2026/12/08'), 'x')).toThrow();
    expect(() => parseUpdatePost('a', RAW.replace('2026-12-08', '2026-13-01'), 'x')).toThrow();
    expect(() => parseUpdatePost('a', RAW.replace('2026-12-08', '2026-02-31'), 'x')).toThrow();
    expect(() => parseUpdatePost('A_B', RAW, 'x')).toThrow(/ファイル名/);
    expect(() => parseUpdatePost('a', RAW.replace('summary: 冒頭の文\n', ''), 'x')).toThrow();
  });
});

describe('sortUpdates', () => {
  it('新しい順に並べ、同じ日は slug の逆順にする', () => {
    const posts = [
      { slug: 'b', date: '2026-11-01' },
      { slug: 'a', date: '2026-12-08' },
      { slug: 'c', date: '2026-12-08' },
    ];
    expect(sortUpdates(posts).map(p => p.slug)).toEqual(['c', 'a', 'b']);
  });
});

/** 文面の正本 (`content/updates/*.mdx`) の決まりを固定する */
describe('content/updates の文面', () => {
  const dir = path.join(process.cwd(), 'content', 'updates');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.mdx'));
  const read = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8');

  it('1 件以上あり、すべて読めて、新しい順に並ぶ', () => {
    expect(files.length).toBeGreaterThan(0);
    const posts = loadUpdates();
    expect(posts).toHaveLength(files.length);
    expect(posts).toEqual(sortUpdates(posts));
    for (const post of posts) {
      expect(`${post.title}${post.summary}${post.body}`).not.toMatch(/\{\{/);
    }
  });

  // 本文の a は外のサイト用 (別のタブで開く)。サイトの中・ページ内のリンクは SitePageLink で書く
  it.each(files)('%s の Markdown のリンクは、外のサイト (https://) だけを指す', file => {
    const hrefs = [...read(file).matchAll(/\]\(([^)\s]+)/g)].map(m => m[1]);
    for (const href of hrefs) expect(href).toMatch(/^https:\/\//);
  });

  // SiteTextBody が見た目を合わせているのは p・h2・リスト・強調・リンク・表だけ。それ以外は記事の見た目になる
  it.each(files)('%s は見出しを ## までにし、引用・区切り線・画像を使わない', file => {
    const body = read(file).split(/^---$/m).slice(2).join('---');
    expect(body).not.toMatch(/^(#{3,}\s|>\s|---$|!\[)/m);
  });

  it.each(files)('%s の SitePageLink は、実在するページの名前を指す', file => {
    const pages = [...read(file).matchAll(/<SitePageLink page="([^"]+)"/g)].map(m => m[1]);
    for (const page of pages) expect(Object.keys(SITE_PAGES)).toContain(page);
  });
});
