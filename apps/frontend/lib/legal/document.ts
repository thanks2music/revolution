import fs from 'fs';
import path from 'path';
import { z } from 'zod';

import { resolvePathRelativeToFrontend } from '@/lib/mdx/articles';
import { parseFrontmatter } from '@/lib/mdx/utils';
import { siteConfig } from '@/lib/metadata';

/**
 * 規約のページ (プライバシーポリシー・利用規約・投稿ガイドライン) の文面。正本は `content/legal/*.mdx`。
 *
 * 文面にはサイト名を書かず `{{SITE_NAME}}` と書き、読み込む時に差し込む (公開の repo にサイト名を書かないため)。
 * 見出し (`## `) ごとに区切り、目次とカードに分ける (Figma v5 A-1〜A-3)。
 */

export const LEGAL_DOCUMENTS = ['privacy', 'terms', 'guidelines'] as const;
export type LegalDocumentKey = (typeof LEGAL_DOCUMENTS)[number];

const FrontmatterSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
  /** 制定日 (YYYY-MM-DD)。ページの末尾に「YYYY年M月D日 制定」と出す */
  enacted: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export type LegalSection = { id: string; title: string; body: string };

export type LegalDocument = z.infer<typeof FrontmatterSchema> & {
  /** 最初の見出しの前の文 (前文) */
  intro: string;
  sections: LegalSection[];
};

const SITE_NAME_PLACEHOLDER = /\{\{SITE_NAME\}\}/g;

/**
 * MDX の文面を、frontmatter・前文・見出しごとの節に分ける (Layer 1、純粋関数)。
 * frontmatter が欠けている・形が違う時は throw する (ビルドで止めるため)。
 */
export function parseLegalDocument(raw: string, siteName: string): LegalDocument {
  // frontmatter (題名・説明) と本文の両方に効くよう、分ける前に 1 回だけ差し込む
  const { metadata, content } = parseFrontmatter(raw.replace(SITE_NAME_PLACEHOLDER, siteName));
  const meta = FrontmatterSchema.parse(metadata);

  const intro: string[] = [];
  const sections: LegalSection[] = [];
  for (const line of content.split(/\r?\n/)) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      sections.push({ id: `section-${sections.length + 1}`, title: heading[1].trim(), body: '' });
    } else if (sections.length === 0) {
      intro.push(line);
    } else {
      sections[sections.length - 1].body += `${line}\n`;
    }
  }

  return {
    ...meta,
    intro: intro.join('\n').trim(),
    sections: sections.map((s) => ({ ...s, body: s.body.trim() })),
  };
}

/** `2026-12-08` → `2026年12月8日` */
export function formatEnactedDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${y}年${m}月${d}日`;
}

/** 規約の文面を読む。ページは静的に作るので、読むのはビルドの時だけ */
export function loadLegalDocument(key: LegalDocumentKey): LegalDocument {
  const dir = resolvePathRelativeToFrontend(path.join('content', 'legal'));
  if (!dir) throw new Error('content/legal が見つかりません');
  const raw = fs.readFileSync(path.join(dir, `${key}.mdx`), 'utf8');
  return parseLegalDocument(raw, siteConfig.name);
}
