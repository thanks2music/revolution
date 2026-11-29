/**
 * public な GitHub Actions のログに出す、別名 (private の辞書の中身) の表記。
 *
 * revolution は public repo で、Actions のログはログインした誰でも読める。作品と会場の別名は
 * revolution-templates (private) のナレッジなので、public なログ (`PUBLIC_LOG=1`) では件数だけにする。
 * 作品名・会場名・slug はサイトに出る値なので、伏せない。
 */
export function describeAliases(aliases: readonly string[], publicLog: boolean): string {
  return publicLog ? `${aliases.length} 件 (別名は public のログに出さない)` : aliases.join(', ');
}
