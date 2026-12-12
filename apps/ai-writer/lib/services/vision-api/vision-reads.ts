/**
 * 記事に使った、Vision が読んだ物の数と、その知らせの文 (Layer 1)。
 *
 * Vision は画像の文字を読み違えることがある (2026-12-07、キャラクター名を別のキャラクターにした実例)。
 * 画像から読んだ品目のある記事を PR 本文と Slack で見分けられるようにし、人が画像と照らして確かめる
 */

/**
 * 記事に使った、Vision が読んだ物の数。メニューは Vision の品目を使った数か、HTML の品目の空欄を埋めた数。
 * キャラクター名は、Vision の名前を記事の一覧に加えた人数
 */
export interface VisionReadCounts {
  menu: number;
  goods: number;
  novelty: number;
  characters: number;
  /**
   * Vision が読んだキャラクター名のうち、名前の辞書にも公式の文章にも無い物 (`findUnconfirmedNames`)。
   * 読み違いのおそれが高いので、名前を挙げて知らせる
   */
  unconfirmedCharacters?: string[];
  /**
   * Vision が読んだ名前のうち、辞書の 1 字違いの名前に寄せた組 (`correctNearMissNames`)。寄せた先が正しいかを、
   * 人が画像と照らして確かめられるように知らせる
   */
  correctedCharacters?: Array<{ from: string; to: string }>;
}

/** 何も使わなかった時の数 */
export const NO_VISION_READS: VisionReadCounts = { menu: 0, goods: 0, novelty: 0, characters: 0 };

/** Vision が読んだ物を 1 つでも記事に使ったか */
export function usedVisionReads(counts: VisionReadCounts): boolean {
  return counts.menu + counts.goods + counts.novelty + counts.characters > 0;
}

/** 「メニュー 11 品・グッズ 6 件・キャラクター名 11 人」(0 の物は書かない) */
export function describeVisionReads(counts: VisionReadCounts): string {
  const parts = [
    counts.menu > 0 ? `メニュー ${counts.menu} 品` : undefined,
    counts.goods > 0 ? `グッズ ${counts.goods} 件` : undefined,
    counts.novelty > 0 ? `ノベルティ ${counts.novelty} 件` : undefined,
    counts.characters > 0 ? `キャラクター名 ${counts.characters} 人` : undefined,
  ];
  return parts.filter((part): part is string => part !== undefined).join('・');
}

/** 「名前 A、名前 B」(未確認の名前が無ければ undefined) */
export function describeUnconfirmedCharacters(counts: Pick<VisionReadCounts, 'unconfirmedCharacters'>): string | undefined {
  const names = counts.unconfirmedCharacters ?? [];
  return names.length > 0 ? names.join('、') : undefined;
}

/** 「元 → 寄せた先、…」(寄せた名前が無ければ undefined)。名前の書き方は `format` で変える (PR 本文はコードの形) */
export function describeCorrectedCharacters(
  counts: Pick<VisionReadCounts, 'correctedCharacters'>,
  format: (name: string) => string = (name) => name
): string | undefined {
  const pairs = counts.correctedCharacters ?? [];
  return pairs.length > 0 ? pairs.map(({ from, to }) => `${format(from)} → ${format(to)}`).join('、') : undefined;
}

/** PR 本文に出す名前 1 つの長さの上限 (画像から読んだ文字列が長くても本文を埋めないように) */
const UNCONFIRMED_NAME_MAX = 40;

/** 記事 PR の本文の先頭に置く注意。Vision の物を使っていなければ空 */
export function describeVisionReadsForPr(counts: VisionReadCounts | undefined): string {
  if (!counts || !usedVisionReads(counts)) return '';
  // 画像から読んだ名前は、1 つずつコードの形で出す (改行・Markdown の記号・`@` のメンションで本文を崩さないように)
  const unconfirmed = (counts.unconfirmedCharacters ?? []).map(codeName).join('、');
  const corrected = describeCorrectedCharacters(counts, codeName);
  return (
    `> 👁️ **画像から読んだ品目があります** (Vision: ${describeVisionReads(counts)})。` +
    '品名・価格・キャラクター名を、公式サイトの画像と照らして確かめてください\n' +
    (unconfirmed
      ? `>\n> ⚠️ **名前の辞書にも公式の文章にも無いキャラクター名**: ${unconfirmed}。読み違いのおそれがあります\n`
      : '') +
    (corrected
      ? `>\n> ⚠️ **辞書の 1 字違いの名前に寄せた、画像から読んだキャラクター名**: ${corrected}。寄せた先が別の人物でないかを、画像で確かめてください\n`
      : '') +
    '\n'
  );
}

/** 名前 1 つを、PR 本文に出すコードの形にする (長さを切り、改行とバッククォートを空白にする) */
function codeName(name: string): string {
  return `\`${name.replace(/[`\r\n]+/g, ' ').trim().slice(0, UNCONFIRMED_NAME_MAX)}\``;
}
