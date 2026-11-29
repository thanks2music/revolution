/**
 * サイトのコピー (文言)。用語は one-more-time の GLOSSARY.md の「サイトの言葉」に合わせる。
 *
 * - キャッチコピー: 短い版はホーム以外のヘッダーに、長い版はホームの最初の画面 (h1) だけに出す
 * - タグライン: ホームのキャッチコピーの下に出す
 *
 * env を import しない (Client Component からも読むため。`lib/env.ts` は import の時点で env を検証する)。
 */
export const CATCH_COPY_SHORT = '期間限定イベントは終わっても、体験は残る。';

/** 長い版。2 行で見せるため行に分けて持つ。強調する語 (`accent`) は 2 行目の中にある */
export const CATCH_COPY_LONG = {
  lines: ['期間限定イベントは終わっても、', '体験した思い出は残っている。'],
  accent: '思い出',
} as const;

export const TAGLINE = '行った人の口コミが、次に行くファンの手がかりになる。';
