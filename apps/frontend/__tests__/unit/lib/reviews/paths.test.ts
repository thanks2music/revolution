import {
  getTitleReviewsPath,
  isReviewSubmitPath,
  isReviewWritingPath,
  parsePageParam,
  reviewPickerPathFor,
  withPage,
} from '@/lib/reviews/paths';

describe('口コミを書く画面のパス', () => {
  it.each([
    ['/review', true],
    ['/review?q=abc', true],
    ['/review#top', true],
    ['/collabo-cafe/12/shibuya/review', true],
    ['/collabo-cafe/12/shibuya/review/', true],
    ['/reviews', false],
    ['/mypage', false],
    ['/collabo-cafe/12/shibuya', false],
  ])('%s → %p', (path, expected) => {
    expect(isReviewWritingPath(path)).toBe(expected);
  });

  it('投稿の画面は種別・企画 ID・開催の slug の形だけ', () => {
    expect(isReviewSubmitPath('/a/1/b/review')).toBe(true);
    expect(isReviewSubmitPath('/a/b/c/review')).toBe(false);
  });
});

describe('口コミの一覧のパス (one-more-time #173)', () => {
  it('作品の口コミの一覧は作品のページの下', () => {
    expect(getTitleReviewsPath('jujutsu-kaisen')).toBe('/titles/jujutsu-kaisen/reviews');
  });

  it('1 ページ目はクエリを付けない', () => {
    expect(withPage('/reviews', 1)).toBe('/reviews');
    expect(withPage('/reviews', 3)).toBe('/reviews?page=3');
  });

  it('書く開催を選ぶ画面を言葉で絞って開く', () => {
    expect(reviewPickerPathFor('呪術廻戦 & X')).toBe(
      `/review?q=${encodeURIComponent('呪術廻戦 & X')}`
    );
  });

  it.each([
    [undefined, 1],
    ['1', 1],
    ['12', 12],
    ['0', null],
    ['01', null],
    ['1.0', null],
    ['-1', null],
    ['abc', null],
    ['123456', null],
    [['1', '2'], null],
  ])('?page=%p → %p', (raw, expected) => {
    expect(parsePageParam(raw as string | string[] | undefined)).toBe(expected);
  });
});
