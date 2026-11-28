/**
 * AI の答えの文章から、JSON のオブジェクトの候補を取り出す (Layer 1、純粋関数)。
 *
 * 答えの形をスキーマで縛れない時のための読み取り。Claude は JSON を一度書いた後に、説明文と直した JSON を
 * 続けて書くことがある (omt #409)。「最初の `{` から最後の `}` まで」を 1 つの JSON として読むと、
 * 2 つの JSON と間の説明文がひとかたまりになって `JSON.parse` が失敗する。
 *
 * 文字列の中の `{` `}` を数えないように、括弧の対応を文字列とエスケープを見ながらたどる。
 */

/**
 * 文章の中の、一番外側の `{ ... }` を前から順にすべて取り出し、`JSON.parse` できた物だけを返す。
 * コードフェンス (```json) の中の JSON も、フェンスを気にせず取り出せる。
 */
export function extractJsonObjectCandidates(text: string): Record<string, unknown>[] {
  const candidates: Record<string, unknown>[] = [];
  let index = 0;

  while (index < text.length) {
    const start = text.indexOf('{', index);
    if (start === -1) break;

    const end = findMatchingBrace(text, start);
    if (end === -1) {
      // 閉じていない `{` (説明文の中の 1 文字など)。後ろの JSON を探せるよう、次の `{` から探し直す
      index = start + 1;
      continue;
    }

    const parsed = tryParseObject(text.slice(start, end + 1));
    if (parsed) candidates.push(parsed);
    // 対応は取れたが JSON ではなかった範囲 (末尾のカンマで壊れた JSON など) の内側は探さない。
    // 内側の小さなオブジェクトを、答えの JSON と取り違えないため
    index = end + 1;
  }

  return candidates;
}

/** `start` の `{` に対応する `}` の位置。対応が取れなければ -1 */
function findMatchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }

  return -1;
}

function tryParseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
