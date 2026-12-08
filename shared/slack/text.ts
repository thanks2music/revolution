/**
 * Slack のメッセージに値を埋め込むための部品。
 *
 * 外部から来た値 (表示名・本文・URL・エラー文など) は、必ず切り詰めてからエスケープする。
 * エスケープの後で切ると、`&amp;` の途中で切れて表示が崩れるため。上限が Slack に届いた文字列で数えられる所
 * (Block Kit の section など) では、entity を割らずに切る {@link escapeAndTruncate} を使う。
 *
 * @module @revolution/slack/text
 */

/** Slack の制御文字 (`&` `<` `>`) をエスケープする。`<!channel>` が混ざると全員に通知が飛ぶため */
export function escapeSlackText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * max 文字を超えたら末尾を `…` にして切り詰める。
 * コードポイント単位で数える (UTF-16 単位で切ると絵文字のサロゲートペアが割れて文字化けする)
 */
export function truncate(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : value;
}

/**
 * エスケープした後の長さが max 字以下になるように切る。Block Kit の section の text (3000 字) のように、
 * 上限が Slack に届いた文字列で数えられる所に使う。「切ってからエスケープ」だと、`&` が `&amp;` (5 字) に
 * 増えて上限を超え、メッセージごと拒まれる (`invalid_blocks`)。末尾で割れた entity (`&am` など) は落とす
 */
export function escapeAndTruncate(value: string, max: number): string {
  const escaped = escapeSlackText(value);
  if (Array.from(escaped).length <= max) return escaped;
  return truncate(escaped, max).replace(/&[a-z]{0,3}…$/, '…');
}

/**
 * 末尾で割れた entity (`&`・`&am`・`&lt` など。{@link escapeSlackText} が作る物は `&amp;` の 5 字が最長)。
 * {@link escapeAndTruncate} の末尾の処理と同じ形
 */
const PARTIAL_ENTITY = /&[a-z]{0,3}$/;

/** 改行で切る時に、上限からどこまで戻ってよいか (字)。これより前にしか改行が無ければ上限で切る */
const NEWLINE_LOOKBACK = 200;

/**
 * エスケープ済みの文を、それぞれ max 字以下に分ける (Block Kit の section を何個かに分けて、全文を載せる時)。
 * コードポイントで数え、entity の途中では切らない。上限の近くに改行があれば、そこで切る
 */
export function chunkSlackText(escaped: string, max: number): string[] {
  const chars = Array.from(escaped);
  const parts: string[] = [];
  let start = 0;
  while (chars.length - start > max) {
    let end = start + max;
    const partial = chars.slice(start, end).join('').match(PARTIAL_ENTITY);
    if (partial) end -= partial[0].length;
    const newline = chars.slice(start, end).lastIndexOf('\n');
    if (newline > 0 && newline > max - NEWLINE_LOOKBACK) end = start + newline + 1;
    // 上限が entity より短くても、1 字は進める (止まらないように)
    if (end <= start) end = start + 1;
    parts.push(chars.slice(start, end).join(''));
    start = end;
  }
  parts.push(chars.slice(start).join(''));
  return parts.filter(part => part.trim() !== '');
}
