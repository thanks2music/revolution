import { describe, expect, it } from '@jest/globals';

import { eventEyecatch, selectEventArticles } from '@/lib/event/articles';
import { R2_IMAGE_HOST } from '@/lib/image-config.mjs';
import type { ArticleIndexItem } from '@/lib/mdx/article-types';

/**
 * `lib/event/articles.ts` (Layer 1): which articles belong to an event page.
 *
 * The link is `event_data.event_slug` = `events.slug` (the ingest's natural key), the same key the
 * title hub uses (`selectTitleArticles`). Unlike the hub, there is no fallback: a title slug alone
 * cannot tell which of the title's events an article is about.
 */

function article(slug: string, date: string, eventSlug?: string, noEventData = false): ArticleIndexItem {
  return {
    slug,
    title: `記事 ${slug}`,
    date,
    excerpt: '',
    categories: [],
    tags: [],
    author: 'AIライター「イベ子」',
    filePath: `apps/ai-writer/content/x/${slug}.mdx`,
    event_type: 'collabo-cafe',
    work_slug: null,
    event_data: noEventData
      ? undefined
      : { primary_category_slug: 'collabo-cafe', title_slugs: ['jujutsu-kaisen'], event_slug: eventSlug, occurrences: [] },
  } as ArticleIndexItem;
}

describe('selectEventArticles', () => {
  it('keeps only the articles whose event_slug is the event, newest first', () => {
    const result = selectEventArticles(
      [
        article('old', '2026-04-09T00:00:00Z', 'jujutsu-cafe'),
        article('other', '2026-08-01T00:00:00Z', 'another-cafe'),
        article('new', '2026-07-26T00:00:00Z', 'jujutsu-cafe'),
        article('mid', '2026-05-28T00:00:00Z', 'jujutsu-cafe'),
      ],
      'jujutsu-cafe',
    );

    expect(result.map((a) => a.slug)).toEqual(['new', 'mid', 'old']);
  });

  it('does not match articles without event_slug or event_data (a title slug alone is not enough)', () => {
    const result = selectEventArticles(
      [article('no-slug', '2026-07-01T00:00:00Z'), article('no-data', '2026-07-02T00:00:00Z', undefined, true)],
      'jujutsu-cafe',
    );

    expect(result).toEqual([]);
  });

  it('returns an empty list when nothing matches', () => {
    expect(selectEventArticles([], 'jujutsu-cafe')).toEqual([]);
  });
});

describe('eventEyecatch', () => {
  const r2 = `https://${R2_IMAGE_HOST}/collabo-cafe/2026/a.webp`;
  const withImage = (ogImage: string | null) => ({ ...article('a', '2026-07-01T00:00:00Z', 'x'), ogImage });

  it('uses the newest article\'s ogImage when it is our own R2 image', () => {
    expect(eventEyecatch([withImage(r2), withImage(null)])).toBe(r2);
  });

  it('returns null for the site-wide default image, another host, or no articles', () => {
    expect(eventEyecatch([withImage('/images/og-image-compressed.png')])).toBeNull();
    expect(eventEyecatch([withImage('https://example.com/a.webp')])).toBeNull();
    expect(eventEyecatch([withImage(null), withImage(r2)])).toBeNull();
    expect(eventEyecatch([])).toBeNull();
  });
});
