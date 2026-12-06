import { describe, expect, it } from '@jest/globals';

import { imageUrlsOfNumbers, labelVisionImages } from '@/lib/services/vision-api/image-label';
import type { VisionImage } from '@/lib/types/vision-api';

const A = 'https://example.com/img/a.jpg';
const B = 'https://example.com/img/b.jpg';
const image = (url: string, slice?: string): VisionImage => ({
  source: slice ? `${url}#slice=${slice}` : url,
  url,
  data: 'AAAA',
  mimeType: 'image/jpeg',
});

describe('labelVisionImages', () => {
  it('元の画像ごとに 1 から番号を振る。切り分けた片は元の画像と同じ番号にし、片の順は変えない', () => {
    const { images, urls } = labelVisionImages([image(A, '1/2'), image(A, '2/2'), image(B)], '画像{{番号}}');

    expect(images.map((i) => [i.source, i.label])).toEqual([
      [`${A}#slice=1/2`, '画像1'],
      [`${A}#slice=2/2`, '画像1'],
      [B, '画像2'],
    ]);
    expect(urls).toEqual([A, B]);
  });

  it('書式の中の番号の置き場所をすべて置き換え、元の画像は書き換えない', () => {
    const original = [image(A)];

    const { images } = labelVisionImages(original, '[{{番号}}] 画像{{番号}}');

    expect(images[0].label).toBe('[1] 画像1');
    expect(original[0]).not.toHaveProperty('label');
  });
});

describe('imageUrlsOfNumbers', () => {
  it('番号を画像の URL にする。範囲の外と整数でない番号を捨て、重複を除いて番号の順に並べる', () => {
    expect(imageUrlsOfNumbers([2, 0, 3, 2, 1.5, -1, 1], [A, B])).toEqual([A, B]);
  });

  it('番号が無ければ空', () => {
    expect(imageUrlsOfNumbers([], [A])).toEqual([]);
  });
});
