/**
 * サイトの文面 (規約・アップデート情報の MDX) は、サイト名を書かず `{{SITE_NAME}}` と書く
 * (公開の repo にサイト名を書かないため)。読み込む時に env のサイト名を差し込む。
 */
const SITE_NAME_PLACEHOLDER = /\{\{SITE_NAME\}\}/g;

/** `{{SITE_NAME}}` をサイト名に置き換える。名前の `$` などを置換の記号として読ませないよう、関数で渡す */
export function fillSiteName(raw: string, siteName: string): string {
  return raw.replace(SITE_NAME_PLACEHOLDER, () => siteName);
}
