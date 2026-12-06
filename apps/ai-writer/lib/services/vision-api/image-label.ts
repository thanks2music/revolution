/**
 * Vision に渡す画像に番号の見出しを付け、Vision が答えた番号を画像の URL に戻す (Layer 1)。
 *
 * 見出しの文言は Templates の `image_label` (プロンプトの一部なので、ここには書かない)。
 * 縦に長い画像を切り分けた片は、元の画像と同じ番号にする (Vision は元の画像の番号で答える)。
 */
import type { VisionImage } from '@/lib/types/vision-api';

/** `image_label` の中で、画像の番号に置き換える部分 */
export const VISION_IMAGE_NUMBER = '{{番号}}';

export interface LabeledVisionImages {
  images: VisionImage[];
  /** 番号 n の画像の URL は `urls[n - 1]` */
  urls: string[];
}

/** 元の画像ごとに 1 から番号を振り、各片に見出しを付ける (片の順は変えない) */
export function labelVisionImages(images: readonly VisionImage[], labelFormat: string): LabeledVisionImages {
  const numbers = new Map<string, number>();
  const labeled = images.map((image) => {
    if (!numbers.has(image.url)) numbers.set(image.url, numbers.size + 1);
    return { ...image, label: labelFormat.split(VISION_IMAGE_NUMBER).join(String(numbers.get(image.url))) };
  });
  return { images: labeled, urls: [...numbers.keys()] };
}

/**
 * Vision が答えた番号を、画像の URL にする。範囲の外の番号は捨てる。番号は `normalizeVisionResponse` が
 * 正の整数にそろえ、重複を除いて小さい順に並べてある (`toImageNumbers`)
 */
export function imageUrlsOfNumbers(numbers: readonly number[], urls: readonly string[]): string[] {
  return numbers.filter((n) => n <= urls.length).map((n) => urls[n - 1]);
}
