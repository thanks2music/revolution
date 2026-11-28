import {
  ATTENDANCE_LABELS,
  FOOD_COST_BAND_LABELS,
  GOODS_COST_BAND_LABELS,
} from '@revolution/reviews/labels';
import type {
  ReviewAttendance,
  ReviewFoodCostBand,
  ReviewGoodsCostBand,
} from '@revolution/schemas/review-constants';

/**
 * 口コミのカードの「並ばずそのまま入った ・ 飲食 ¥2,000〜3,000」の行 (答えた物だけを並べる)。
 * 開催のページの口コミ (`ReviewCard`) と、ページの外に出す口コミ (`ReviewExcerptCard`) で使う
 */
export function reviewFacts(review: {
  attendance: ReviewAttendance | null;
  foodCostBand: ReviewFoodCostBand | null;
  goodsCostBand: ReviewGoodsCostBand | null;
}): string[] {
  return [
    review.attendance && ATTENDANCE_LABELS[review.attendance],
    review.foodCostBand && `飲食 ${FOOD_COST_BAND_LABELS[review.foodCostBand]}`,
    review.goodsCostBand && `グッズ ${GOODS_COST_BAND_LABELS[review.goodsCostBand]}`,
  ].filter((fact): fact is string => Boolean(fact));
}
