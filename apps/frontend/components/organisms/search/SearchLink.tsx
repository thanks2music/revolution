import Link from 'next/link';
import type { ComponentProps } from 'react';

/**
 * 検索の条件 (絞り込み・並び替え・ページ) を変えるリンク。rel="nofollow" を必ず付ける。
 *
 * 条件の組み合わせごとに URL が増え、組み合わせは無限にあるので、クローラーに辿らせない
 * (app/robots.ts で /search を disallow しているのと同じ理由)。条件を変えるリンクを足す時は、
 * next/link ではなくこれを使う (付け忘れても何も落ちないため)
 */
export function SearchLink(props: Omit<ComponentProps<typeof Link>, 'rel'>) {
  return <Link {...props} rel="nofollow" />;
}
