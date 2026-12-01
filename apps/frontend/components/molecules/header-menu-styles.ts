/**
 * PC のヘッダーのメニュー (Figma の「探す ▾」「⋯」) の見た目。PcNav と AuthNav が使う。
 * 値を Figma に合わせて直す時は、ここだけを直す。
 */

/** キーボードのフォーカスの輪 */
export const FOCUS_RING =
  'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2';

/** メニューの中身 (幅 220・内側の余白 6) */
export const MENU_CONTENT = 'w-[220px] p-1.5';

/** メニューを開く元のボタンとの間 */
export const MENU_SIDE_OFFSET = 6;

/** メニューの中の項目 (高さ 41・左右 18) */
export const MENU_ITEM = 'px-[18px] py-2.5 text-sm text-ink-strong';
