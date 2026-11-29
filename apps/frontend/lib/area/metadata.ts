import type { Metadata } from 'next';

import { generateContentMetadata } from '@/lib/metadata';

/**
 * エリアのページの metadata。仮のページなので検索に載せない (noindex、回遊は辿らせる)。
 * 本実装 (one-more-time #428) で公開する時は、ここの robots を外す
 */
export function areaMetadata(args: { title: string; description: string; path: string }): Metadata {
  return { ...generateContentMetadata(args), robots: { index: false, follow: true } };
}
