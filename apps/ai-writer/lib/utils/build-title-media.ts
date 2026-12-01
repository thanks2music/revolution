/**
 * 記事の `event_data.title_media` (作品ごとの媒体) を組み立てる (Layer 1、純粋関数)。
 *
 * 作品の媒体は 1 つに決めず、記事から貯める集まりにする (2026-11-30、one-more-time #371)。
 * 例: ヒロアカは漫画とアニメ、ドズル社 × はぴだんぶいはドズル社が YouTuber、はぴだんぶいがキャラクター。
 *
 * 決め方:
 * - 作品ごとの媒体は、抽出の `works[].media_type`
 * - 主の作品には、抽出の `メディアタイプ` と、`原作タイプ` から寄せた媒体も足す (原作が漫画のアニメなら
 *   漫画とアニメ)。どちらとも取れる原作タイプ (`SOURCE_TYPE_MEDIA` に無い物) は足さない
 * - 原作から寄せた媒体を足すのは、主の作品の媒体が原作を翻案した媒体 (`ADAPTATION_MEDIA`) か、媒体が分からない時。
 *   作曲もする歌い手に musician、VTuber に youtuber が混ざらないように (2026-11-30 BOSS 決定)
 * - 作品の slug は、作品名を辞書で引いて決める。辞書に無い作品は、作品が 1 つの時だけ `title_slugs` の
 *   先頭を使う (複数の時は対応が決まらないので入れない。推測で埋めない)
 * - `title_slugs` に無い slug と、`other`・知らない値は入れない (寛容な読み取りの経路では LLM の値がそのまま来る)
 */
import { TitleMediaEnum, type TitleMedia } from '@revolution/schemas/media-type';

export interface WorkWithMedia {
  title: string;
  is_primary?: boolean;
  media_type?: string | null;
}

/**
 * 原作タイプ → 作品の媒体。原作の媒体なので、主の作品の媒体に足す。
 * どちらとも取れる値 (`studio_production` / `original_with_creator` / `illustrator_based` / `other`) は
 * 載せない (2026-11-30 BOSS 確定)
 */
export const SOURCE_TYPE_MEDIA: Readonly<Record<string, TitleMedia>> = {
  manga_based: 'manga',
  novel_based: 'novel',
  picture_book_based: 'picture_book',
  game_creator_based: 'game',
  music_creator_based: 'musician',
  original_anime: 'anime',
  game_original: 'game',
  character_brand: 'character',
  vocaloid_character: 'vocaloid',
  youtuber: 'youtuber',
  idol: 'idol',
  voice_actor: 'voice_actor',
  tokusatsu: 'tokusatsu',
};

/** 原作を翻案した媒体。主の作品がこれらの時だけ、原作から寄せた媒体を足す */
export const ADAPTATION_MEDIA: ReadonlySet<TitleMedia> = new Set([
  'anime',
  'anime_movie',
  'manga',
  'game',
  'drama',
  'movie',
  'stage',
]);

function toTitleMedia(value: string | null | undefined): TitleMedia | null {
  const parsed = TitleMediaEnum.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function buildTitleMedia(params: {
  works: readonly WorkWithMedia[];
  titleSlugs: readonly string[];
  /** 抽出の `メディアタイプ` (主の作品の媒体) */
  primaryMediaType?: string | null;
  /** 抽出の `原作タイプ` (主の作品の原作) */
  sourceType?: string | null;
  /** 日本語の作品名 → 辞書の slug (辞書に無ければ null) */
  slugOfTitle: (title: string) => string | null;
}): Record<string, TitleMedia[]> | undefined {
  const { works, titleSlugs, primaryMediaType, sourceType, slugOfTitle } = params;
  const primary = works.find((work) => work.is_primary) ?? works[0];
  const result = new Map<string, Set<TitleMedia>>();

  for (const work of works) {
    const slug = slugOfTitle(work.title) ?? (works.length === 1 ? (titleSlugs[0] ?? null) : null);
    if (slug === null || !titleSlugs.includes(slug)) continue;

    const media = [toTitleMedia(work.media_type)];
    if (work === primary) {
      const primaryMedia = toTitleMedia(primaryMediaType);
      media.push(primaryMedia);
      // 原作の媒体は、主の作品が翻案ではない媒体 (歌い手・VTuber など) と分かっている時だけ足さない。
      // 媒体が分からない時 (補った値を使わない時など) は、原作の媒体だけでも残す
      const known = [primaryMedia, toTitleMedia(work.media_type)].filter((m): m is TitleMedia => m !== null);
      const adapted = known.length === 0 || known.some((m) => ADAPTATION_MEDIA.has(m));
      // 自分のキーだけを見る (寛容な読み取りの経路で 'constructor' などが来ても、継承した値を媒体にしない)
      if (adapted && sourceType && Object.hasOwn(SOURCE_TYPE_MEDIA, sourceType)) media.push(SOURCE_TYPE_MEDIA[sourceType]);
    }
    for (const value of media) {
      if (value === null) continue;
      const set = result.get(slug) ?? new Set<TitleMedia>();
      set.add(value);
      result.set(slug, set);
    }
  }

  if (result.size === 0) return undefined;
  return Object.fromEntries([...result].map(([slug, set]) => [slug, [...set]]));
}
