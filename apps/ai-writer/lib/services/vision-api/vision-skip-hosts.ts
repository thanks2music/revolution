/**
 * Vision を呼ばないサイト (2026-11-23 BOSS 決定)
 *
 * 品目が画像の中にしか無い公式ページのうち、Vision の費用に見合わない小規模なサイトは、画像を読まない。
 * 品名の無い節は、テンプレートの汎用の文章と画像だけで書く。一覧は Templates の `store-url-patterns.yaml` の
 * `vision_skip_hosts` (公式サイトのホスト)
 */

import { listsHost } from '@/lib/utils/url';

/** 公式サイトの URL のホストが一覧にあるか。URL として読めなければ false */
export function skipsVision(officialUrl: string | null | undefined, hosts: unknown): boolean {
  return listsHost(officialUrl, hosts);
}
