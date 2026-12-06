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
  const urls: string[] = [];
  const labeled = images.map((image) => {
    let index = urls.indexOf(image.url);
    if (index === -1) index = urls.push(image.url) - 1;
    return { ...image, label: labelFormat.split(VISION_IMAGE_NUMBER).join(String(index + 1)) };
  });
  return { images: labeled, urls };
}

/** Vision が答えた番号を、画像の URL にする。範囲の外の番号は捨て、重複を除き、番号の順に並べる */
export function imageUrlsOfNumbers(numbers: readonly number[], urls: readonly string[]): string[] {
  const valid = [...new Set(numbers)].filter((n) => Number.isInteger(n) && n >= 1 && n <= urls.length);
  return valid.sort((a, b) => a - b).map((n) => urls[n - 1]);
}
