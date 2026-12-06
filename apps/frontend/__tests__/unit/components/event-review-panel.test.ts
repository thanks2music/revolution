import { describe, expect, it } from '@jest/globals';

import { endingText } from '@/components/molecules/reviews/EventReviewsSummary';

/**
 * The days-left line in the PC side panel (`EventReviewPanel`). With two or more ongoing venues it
 * must say it is about the venue that ends first; "ends in 3 days" alone reads as if the whole
 * event ended then (a deliberate change from the Figma copy, 2026-12-07).
 */
describe('endingText', () => {
  it('states the days left plainly when only one venue is ongoing', () => {
    expect(endingText(1, 3)).toBe('あと3日で終了します。');
    expect(endingText(1, 0)).toBe('今日で終了します。');
  });

  it('says it is the venue that ends first when several are ongoing', () => {
    expect(endingText(2, 3)).toBe('いちばん早く終わる会場は、あと3日で終了します。');
    expect(endingText(4, 0)).toBe('いちばん早く終わる会場は、今日で終了します。');
  });
});
