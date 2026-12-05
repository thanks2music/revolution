/**
 * 一覧に無い作品・会場の下書きの slug を作る (2026-12-06)。
 *
 * slug は slug 生成の AI (`generateSlugWithFallback`) で作る。テストでは `generateSlug` を差し替える。
 * - 作品: 作品名から (公式の英語名を優先する作品のプロンプト)。英語名が分からず作れなければ、ローマ字のプロンプトで作り直す
 *   (下書きは BOSS が直すので、作れないより作る方を採る)
 * - 会場: `{ブランド}-{立地}`。ブランドが brand-slugs にあればその slug、新しいブランドなら AI がブランドの slug も作る。
 *   ブランドを決められなかった会場は、名前全体から作る
 *
 * 作れなかった物 (AI と ASCII の両方が失敗) は下書きに入れず、`failed` に返す (記事 PR の本文で知らせる)。
 */
import { TITLE_SLUG_REGEX } from '@revolution/schemas/title';
import { VENUE_SLUG_REGEX } from '@revolution/schemas/venue';

import { findParentCandidate, type DraftVenue, type DraftWork, type MastersDraft, type ResolvedDraftBrand } from './build-masters-draft';
import type { UnknownMasters } from './find-unknown-masters';

export type GenerateSlug = (
  text: string,
  context: 'anime title' | 'work name' | 'brand name' | 'venue location' | 'venue name',
) => Promise<string>;

export interface ResolveDraftSlugsResult {
  draft: MastersDraft;
  /** slug を作れなかった作品・会場の名前と理由 */
  failed: Array<{ name: string; reason: string }>;
}

function checked(slug: string, pattern: RegExp, label: string): string {
  if (!pattern.test(slug)) throw new Error(`${label} の slug "${slug}" が形式に合いません`);
  return slug;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export async function resolveDraftSlugs(
  unknown: UnknownMasters,
  options: { generateSlug: GenerateSlug; dictionaryNames: Iterable<string> },
): Promise<ResolveDraftSlugsResult> {
  const { generateSlug } = options;
  const dictionaryNames = [...options.dictionaryNames];
  const failed: ResolveDraftSlugsResult['failed'] = [];
  const works: DraftWork[] = [];
  const venues: DraftVenue[] = [];
  const brandSlugCache = new Map<string, string>();
  const newBrandSlug = async (name: string): Promise<string> => {
    const slug = brandSlugCache.get(name) ?? (await generateSlug(name, 'brand name'));
    brandSlugCache.set(name, slug);
    return slug;
  };

  for (const work of unknown.works) {
    try {
      const slug = checked(
        await generateSlug(work.name, 'anime title').catch(() => generateSlug(work.name, 'work name')),
        TITLE_SLUG_REGEX,
        work.name,
      );
      works.push({ ...work, slug, parentCandidate: findParentCandidate(work.name, dictionaryNames) });
    } catch (error) {
      failed.push({ name: work.name, reason: reasonOf(error) });
    }
  }

  for (const venue of unknown.venues) {
    try {
      let brand: ResolvedDraftBrand;
      let slug: string;
      if (venue.brand.kind === 'none' || venue.location === null) {
        // ブランドを決められない (または名前がブランド名だけ) 時は、名前全体から作る
        brand = venue.brand.kind === 'known' ? venue.brand : { kind: 'none' };
        slug = await generateSlug(venue.name, 'venue name');
      } else {
        const brandSlug = venue.brand.kind === 'known' ? venue.brand.slug : await newBrandSlug(venue.brand.name);
        brand = { kind: venue.brand.kind, name: venue.brand.name, slug: brandSlug };
        slug = `${brandSlug}-${await generateSlug(venue.location, 'venue location')}`;
      }
      venues.push({
        label: venue.label,
        name: venue.name,
        slug: checked(slug, VENUE_SLUG_REGEX, venue.name),
        brand,
        prefecture: venue.prefecture,
      });
    } catch (error) {
      failed.push({ name: venue.name, reason: reasonOf(error) });
    }
  }

  return { draft: { works, venues, unpairedSlugs: unknown.unpairedSlugs }, failed };
}
