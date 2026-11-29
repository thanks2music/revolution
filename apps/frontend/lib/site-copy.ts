/**
 * サイトのコピー (文言)。用語は one-more-time の GLOSSARY.md の「サイトの言葉」に合わせる。
 *
 * - キャッチコピー: 短い版はホーム以外のヘッダーに、長い版はホームの最初の画面 (h1) だけに出す
 * - タグライン: ホームのキャッチコピーの下に出す
 * - ブランドの式: ホームの「サイトについて」の節に出す
 *
 * env を import しない (Client Component からも読むため。`lib/env.ts` は import の時点で env を検証する)。
 */
export const CATCH_COPY_SHORT = '期間限定イベントは終わっても、体験は残る。';

/**
 * 長い版。2 行で見せるため行に分けて持つ。2 行目は、強調する語 (`accent`) の前・語・後ろに分けて持つ
 * (文字列を語で分けると、語の書き換えで文が欠けるため)
 */
export const CATCH_COPY_LONG = {
  firstLine: '期間限定イベントは終わっても、',
  secondLine: { before: '体験した', accent: '思い出', after: 'は残っている。' },
} as const;

export const TAGLINE = '行った人の口コミが、次に行くファンの手がかりになる。';

export const BRAND_FORMULA = '体験×推し=思い出';
