/**
 * 都道府県と、エリアのページの URL に使うローマ字 (Layer 1)。並びは JIS X 0401 の順。
 * エリアのページは仮 (2026-11-29)。本実装は one-more-time の Issue で行う
 */
export const PREFECTURES = [
  ['北海道', 'hokkaido'],
  ['青森県', 'aomori'],
  ['岩手県', 'iwate'],
  ['宮城県', 'miyagi'],
  ['秋田県', 'akita'],
  ['山形県', 'yamagata'],
  ['福島県', 'fukushima'],
  ['茨城県', 'ibaraki'],
  ['栃木県', 'tochigi'],
  ['群馬県', 'gunma'],
  ['埼玉県', 'saitama'],
  ['千葉県', 'chiba'],
  ['東京都', 'tokyo'],
  ['神奈川県', 'kanagawa'],
  ['新潟県', 'niigata'],
  ['富山県', 'toyama'],
  ['石川県', 'ishikawa'],
  ['福井県', 'fukui'],
  ['山梨県', 'yamanashi'],
  ['長野県', 'nagano'],
  ['岐阜県', 'gifu'],
  ['静岡県', 'shizuoka'],
  ['愛知県', 'aichi'],
  ['三重県', 'mie'],
  ['滋賀県', 'shiga'],
  ['京都府', 'kyoto'],
  ['大阪府', 'osaka'],
  ['兵庫県', 'hyogo'],
  ['奈良県', 'nara'],
  ['和歌山県', 'wakayama'],
  ['鳥取県', 'tottori'],
  ['島根県', 'shimane'],
  ['岡山県', 'okayama'],
  ['広島県', 'hiroshima'],
  ['山口県', 'yamaguchi'],
  ['徳島県', 'tokushima'],
  ['香川県', 'kagawa'],
  ['愛媛県', 'ehime'],
  ['高知県', 'kochi'],
  ['福岡県', 'fukuoka'],
  ['佐賀県', 'saga'],
  ['長崎県', 'nagasaki'],
  ['熊本県', 'kumamoto'],
  ['大分県', 'oita'],
  ['宮崎県', 'miyazaki'],
  ['鹿児島県', 'kagoshima'],
  ['沖縄県', 'okinawa'],
] as const;

export type Prefecture = (typeof PREFECTURES)[number][0];

const BY_NAME = new Map<string, string>(PREFECTURES.map(([name, slug]) => [name, slug]));
const BY_SLUG = new Map<string, string>(PREFECTURES.map(([name, slug]) => [slug, name]));
const BY_SHORT = new Map<string, string>(
  PREFECTURES.map(([name]) => [name === '北海道' ? name : name.replace(/[都府県]$/, ''), name])
);

/** 都道府県名 → URL のローマ字。都道府県名でなければ null */
export function toAreaSlug(prefecture: string): string | null {
  return BY_NAME.get(prefecture) ?? null;
}

/** URL のローマ字 → 都道府県名。知らないローマ字なら null */
export function fromAreaSlug(slug: string): string | null {
  return BY_SLUG.get(slug) ?? null;
}

/** 「東京都」→「東京」のように、都府県を外した短い名前 (北海道はそのまま)。タイルの小さい文字に使う */
export function shortPrefectureName(prefecture: string): string {
  return prefecture === '北海道' ? prefecture : prefecture.replace(/[都府県]$/, '');
}

/** 会場の地域の表示 (「東京都 渋谷区」) から都道府県を取り出す。都道府県名で始まらなければ null */
export function prefectureOfRegion(region: string): string | null {
  const first = region.trim().split(/\s+/)[0] ?? '';
  if (BY_NAME.has(first)) return first;
  // 都府県を付けずに登録された会場 (「東京」など) も拾う。会場の都道府県は列の制約が無く、書き方がゆれうるため
  return BY_SHORT.get(first) ?? null;
}

export function getAreaUrl(prefecture: string): string | null {
  const slug = toAreaSlug(prefecture);
  return slug ? `/areas/${slug}` : null;
}
