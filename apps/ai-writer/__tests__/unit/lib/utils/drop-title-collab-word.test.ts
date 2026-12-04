/**
 * Layer 1: 上限を超えたタイトルから、足した「コラボ」を外す (omt #409)。
 */

import { dropTitleCollabWord } from '@/lib/utils/drop-title-collab-word';

describe('dropTitleCollabWord', () => {
  it('上限を超えていれば「よりコラボ開催」を「より開催」にする (2026-11-29 の Claude の 41 文字の案)', () => {
    const title = '弱虫ペダル LIMIT BREAK カフェ in 東京 11月28日よりコラボ開催';
    expect(title.length).toBe(41);

    expect(dropTitleCollabWord(title, 40)).toBe('弱虫ペダル LIMIT BREAK カフェ in 東京 11月28日より開催');
  });

  it('末尾だけで収まらなければ「コラボカフェ in」も「カフェ in」にする', () => {
    const title = 'とても長い作品名のコラボレーション企画 コラボカフェ in 東京 11月28日よりコラボ開催';
    expect(dropTitleCollabWord(title, 40)).toBe('とても長い作品名のコラボレーション企画 カフェ in 東京 11月28日より開催');
  });

  it('末尾で収まれば「コラボカフェ in」は残す', () => {
    const title = '呪術廻戦 コラボカフェ in 池袋 9月25日よりコラボ開催 第二弾の記念';
    const result = dropTitleCollabWord(title, title.length - 3);
    expect(result).toBe('呪術廻戦 コラボカフェ in 池袋 9月25日より開催 第二弾の記念');
  });

  it('上限に収まっていれば触れない', () => {
    const title = 'ハイキュー!! × アニカフェ池袋 9月25日よりコラボ開催';
    expect(dropTitleCollabWord(title, 40)).toBe(title);
  });

  it('外す所が無ければ入力のまま (上限を超えたまま返し、検証で落とす)', () => {
    const title = 'TVアニメ『弱虫ペダル LIMIT BREAK』 カフェ in 東京 11月28日より開催';
    expect(dropTitleCollabWord(title, 40)).toBe(title);
  });

  it('外すと「カフェ」も「コラボ」も無くなるなら外さない (event_type_visibility。作り直しに回す)', () => {
    const title = 'とても長い作品名の特別な記念企画 × スイーツの店 12月19日よりコラボ開催';
    expect(dropTitleCollabWord(title, 30)).toBe(title);
  });

  it('「{種別} in {場所}」の形 (ポップアップストアなど) は、カフェ・コラボが無くなっても外す', () => {
    const title = 'とても長い作品名の特別な記念企画 ポップアップストア in 渋谷 12月1日よりコラボ開催';
    expect(dropTitleCollabWord(title, title.length - 2)).toBe('とても長い作品名の特別な記念企画 ポップアップストア in 渋谷 12月1日より開催');
  });
});
