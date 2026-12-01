import { buildTitleMedia, SOURCE_TYPE_MEDIA } from '@/lib/utils/build-title-media';

const dictionary: Record<string, string> = {
  僕のヒーローアカデミア: 'my-hero-academia',
  ドズル社: 'dozle',
  はぴだんぶい: 'hapidanbui',
};
const slugOfTitle = (title: string) => dictionary[title] ?? null;

describe('buildTitleMedia', () => {
  it('主の作品に、メディアタイプと原作タイプから寄せた媒体をまとめる (原作が漫画のアニメ)', () => {
    expect(
      buildTitleMedia({
        works: [{ title: '僕のヒーローアカデミア', is_primary: true, media_type: 'anime' }],
        titleSlugs: ['my-hero-academia'],
        primaryMediaType: 'anime',
        sourceType: 'manga_based',
        slugOfTitle,
      }),
    ).toEqual({ 'my-hero-academia': ['anime', 'manga'] });
  });

  it('コラボの作品ごとに別の媒体を持つ (主の作品だけに抽出のメディアタイプを足す)', () => {
    expect(
      buildTitleMedia({
        works: [
          { title: 'ドズル社', is_primary: true, media_type: 'youtuber' },
          { title: 'はぴだんぶい', is_primary: false, media_type: 'character' },
        ],
        titleSlugs: ['dozle', 'hapidanbui'],
        primaryMediaType: 'youtuber',
        sourceType: 'youtuber',
        slugOfTitle,
      }),
    ).toEqual({ dozle: ['youtuber'], hapidanbui: ['character'] });
  });

  it('どちらとも取れる原作タイプは足さない', () => {
    for (const sourceType of ['studio_production', 'original_with_creator', 'illustrator_based', 'other']) {
      expect(SOURCE_TYPE_MEDIA[sourceType]).toBeUndefined();
    }
    expect(
      buildTitleMedia({
        works: [{ title: 'ドズル社', is_primary: true, media_type: null }],
        titleSlugs: ['dozle'],
        primaryMediaType: 'anime_movie',
        sourceType: 'studio_production',
        slugOfTitle,
      }),
    ).toEqual({ dozle: ['anime_movie'] });
  });

  it('原作から寄せた媒体は、主の作品が翻案の媒体の時だけ足す (歌い手に musician、VTuber に youtuber を混ぜない)', () => {
    expect(
      buildTitleMedia({
        works: [{ title: 'ドズル社', is_primary: true, media_type: 'utaite' }],
        titleSlugs: ['dozle'],
        primaryMediaType: 'utaite',
        sourceType: 'music_creator_based',
        slugOfTitle,
      }),
    ).toEqual({ dozle: ['utaite'] });
    expect(
      buildTitleMedia({
        works: [{ title: 'ドズル社', is_primary: true, media_type: 'vtuber' }],
        titleSlugs: ['dozle'],
        primaryMediaType: 'vtuber',
        sourceType: 'youtuber',
        slugOfTitle,
      }),
    ).toEqual({ dozle: ['vtuber'] });
    expect(
      buildTitleMedia({
        works: [{ title: 'ドズル社', is_primary: true, media_type: 'anime' }],
        titleSlugs: ['dozle'],
        primaryMediaType: 'anime',
        sourceType: 'picture_book_based',
        slugOfTitle,
      }),
    ).toEqual({ dozle: ['anime', 'picture_book'] });
  });

  it('知らない原作タイプ (constructor 等) から媒体を作らない', () => {
    expect(
      buildTitleMedia({
        works: [{ title: 'ドズル社', is_primary: true, media_type: 'anime' }],
        titleSlugs: ['dozle'],
        sourceType: 'constructor',
        slugOfTitle,
      }),
    ).toEqual({ dozle: ['anime'] });
  });

  it('媒体が分からない時は、原作の媒体だけでも残す', () => {
    expect(
      buildTitleMedia({
        works: [{ title: '僕のヒーローアカデミア', is_primary: true, media_type: null }],
        titleSlugs: ['my-hero-academia'],
        primaryMediaType: null,
        sourceType: 'manga_based',
        slugOfTitle,
      }),
    ).toEqual({ 'my-hero-academia': ['manga'] });
  });

  it('other と知らない値は入れず、何も残らなければ undefined', () => {
    expect(
      buildTitleMedia({
        works: [{ title: 'ドズル社', is_primary: true, media_type: 'podcast' }],
        titleSlugs: ['dozle'],
        primaryMediaType: 'other',
        sourceType: 'other',
        slugOfTitle,
      }),
    ).toBeUndefined();
  });

  it('辞書に無い作品は、作品が 1 つの時だけ title_slugs の先頭を使う', () => {
    expect(
      buildTitleMedia({
        works: [{ title: '新しい作品', is_primary: true, media_type: 'game' }],
        titleSlugs: ['new-work'],
        slugOfTitle,
      }),
    ).toEqual({ 'new-work': ['game'] });

    expect(
      buildTitleMedia({
        works: [
          { title: 'ドズル社', is_primary: true, media_type: 'youtuber' },
          { title: '新しい作品', is_primary: false, media_type: 'game' },
        ],
        titleSlugs: ['dozle', 'new-work'],
        slugOfTitle,
      }),
    ).toEqual({ dozle: ['youtuber'] });
  });

  it('title_slugs に無い slug は入れない (記事の更新で既存の slug に戻した時など)', () => {
    expect(
      buildTitleMedia({
        works: [{ title: '僕のヒーローアカデミア', is_primary: true, media_type: 'anime' }],
        titleSlugs: ['boku-no-hero-academia'],
        slugOfTitle,
      }),
    ).toBeUndefined();
  });

  it('主の作品の印が無ければ先頭を主とみなす', () => {
    expect(
      buildTitleMedia({
        works: [{ title: '僕のヒーローアカデミア', media_type: null }],
        titleSlugs: ['my-hero-academia'],
        primaryMediaType: 'anime',
        slugOfTitle,
      }),
    ).toEqual({ 'my-hero-academia': ['anime'] });
  });
});
