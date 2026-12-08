import fs from 'fs';
import path from 'path';

import {
  LEGAL_DOCUMENTS,
  formatEnactedDate,
  loadLegalDocument,
  parseLegalDocument,
} from '@/lib/legal/document';
import { SITE_PAGES } from '@/lib/site-pages';

// lib/env は読み込みの時にサーバーの env をすべて検査する。CI には env が無いので、
// ほかのテストと同じくサイトの情報だけを置き換える。
jest.mock('@/lib/env', () => ({
  env: {
    NEXT_PUBLIC_SITE_NAME: 'テストサイト名',
    NEXT_PUBLIC_SITE_DESCRIPTION: 'テスト説明',
    NEXT_PUBLIC_SITE_URL: 'https://example.com',
  },
}));

const RAW = `---
title: {{SITE_NAME}}の規約
description: 説明
enacted: 2026-12-08
---

前文です。{{SITE_NAME}}を使う方へ。

## 1. 最初の節

本文 1。

- 項目

## 第 2 条 (次の節)

本文 2。
`;

describe('parseLegalDocument', () => {
  it('frontmatter・前文・見出しごとの節に分け、サイト名を差し込む', () => {
    const doc = parseLegalDocument(RAW, 'テストサイト');

    expect(doc.title).toBe('テストサイトの規約');
    expect(doc.enacted).toBe('2026-12-08');
    expect(doc.intro).toBe('前文です。テストサイトを使う方へ。');
    expect(doc.sections).toEqual([
      { id: 'section-1', title: '1. 最初の節', body: '本文 1。\n\n- 項目' },
      { id: 'section-2', title: '第 2 条 (次の節)', body: '本文 2。' },
    ]);
  });

  it('frontmatter が無い・制定日の形が違う時は throw する (ビルドで止める)', () => {
    expect(() => parseLegalDocument('## 見出し\n本文', 'x')).toThrow();
    expect(() =>
      parseLegalDocument('---\ntitle: a\ndescription: b\nenacted: 2026年12月8日\n---\n', 'x')
    ).toThrow();
  });
});

describe('formatEnactedDate', () => {
  it('YYYY-MM-DD を「YYYY年M月D日」にする', () => {
    expect(formatEnactedDate('2026-12-08')).toBe('2026年12月8日');
  });
});

/**
 * 文面の正本 (`content/legal/*.mdx`) の決まりを固定する。
 * - 公開の repo にサイト名を書かない (`{{SITE_NAME}}` で書き、読み込む時に env のサイト名を差し込む)
 * - サイトの中のページへのリンクは SitePageLink で書く (まだ無いページを文字だけにするため)
 */
describe('content/legal の文面', () => {
  const read = (key: string) =>
    fs.readFileSync(path.join(process.cwd(), 'content', 'legal', `${key}.mdx`), 'utf8');

  it.each(LEGAL_DOCUMENTS)('%s は読めて、節が 1 つ以上ある', key => {
    const doc = parseLegalDocument(read(key), 'テストサイト');
    expect(doc.sections.length).toBeGreaterThan(0);
    expect(doc.intro).not.toBe('');
  });

  it.each(LEGAL_DOCUMENTS)(
    '%s はサイト名を {{SITE_NAME}} で書き、読み込むと env のサイト名になる',
    key => {
      expect(read(key)).toContain('{{SITE_NAME}}');
      const doc = loadLegalDocument(key);
      const text = [doc.title, doc.description, doc.intro, ...doc.sections.map(s => s.body)].join(
        '\n'
      );
      expect(text).toContain('テストサイト名');
      expect(text).not.toContain('{{SITE_NAME}}');
    }
  );

  it.each(LEGAL_DOCUMENTS)('%s はサイトの中へ Markdown のリンクを張らない', key => {
    expect(read(key)).not.toMatch(/\]\(\//);
  });

  it.each(LEGAL_DOCUMENTS)('%s の SitePageLink は、実在するページの名前を指す', key => {
    const pages = [...read(key).matchAll(/<SitePageLink page="([^"]+)"/g)].map(m => m[1]);
    for (const page of pages) expect(Object.keys(SITE_PAGES)).toContain(page);
  });
});
