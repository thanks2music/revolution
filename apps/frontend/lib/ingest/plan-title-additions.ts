/**
 * 取り込みで作品を足し、作品の媒体を貯める計画 (Layer 1 純粋関数、2026-11-30)。
 *
 * 作品と会場の一覧のうち、seed が DB に入れるのは手書きの辞書の `kind` か `media` がある作品だけ
 * (build-master-seed.ts)。辞書 (手書き + 自動生成、約 4,200 件) にあるその他の作品は、記事に出てきた時に
 * ここで DB に作る。人手のキューに `unknown_title` として残るのは、辞書にも無い作品だけになる。
 *
 * - 作るのは、記事の `title_slugs` の slug が DB に無く (slug も正規化した別名も当たらない)、辞書の slug と
 *   一致する作品。名前は辞書の作品名 (キー)。別名は seed と同じく作品名と aliases を正規化して入れる
 *   (DB にもう別の作品の別名としてある物は入れない)
 * - 記事の slug が辞書の slug に無くても、辞書の作品の slug の形の別名に当たれば、その作品を作る (2026-12-06)。
 *   一覧に無い作品の下書きでは、記事の slug と辞書の slug が違うことがあり、記事の slug を別名に残して結ぶため。
 *   作る作品の別名にその slug も入るので、記事はその別名で作品に当たる。辞書の作品が DB にもうあれば、作らずに別名だけ足す
 * - 辞書で slug を変えた作品 (辞書の別名に旧い slug があり、DB にその旧い slug の作品がある) は、作らずに改名する
 *   (seed の改名と同じ。旧い slug は別名に残す)。作品が 2 つに分かれないように。改名するのは旧い slug の行 1 つだけで、
 *   子の作品の行を親にまとめる統合は seed だけが行う (その親は seed の対象にする。build-master-seed.ts の planTitleRenames)
 * - 作品の媒体は、記事の `event_data.title_media` を作品ごとに和集合にする。slug は作品の解決と同じ
 *   (slug か正規化した別名) で引く。媒体を固定した作品 (`media_locked`) への書き込みを止めるのは DB 側の条件
 */
import type { TitleMedia } from '@revolution/schemas/media-type';
import { TITLE_SLUG_REGEX } from '@revolution/schemas/title';

import type { TitleRomajiYaml } from './build-master-seed';
import { normalizeAlias } from './normalize-alias';
import type { ArticleEventData, MasterSnapshot } from './plan-ingest';

export interface DictionaryTitle {
  slug: string;
  name: string;
  aliases: string[];
}

/** 辞書 (手書きを先に、自動生成を後に) から slug → 作品を作る。同じ slug は先に読んだ方 (手書き) を使う */
export function buildTitleDictionary(...yamls: readonly TitleRomajiYaml[]): Map<string, DictionaryTitle> {
  const dictionary = new Map<string, DictionaryTitle>();
  for (const yaml of yamls) {
    for (const [name, entry] of Object.entries(yaml.titles ?? {})) {
      const slug = typeof entry === 'string' ? entry : entry.slug;
      if (!TITLE_SLUG_REGEX.test(slug) || dictionary.has(slug)) continue;
      dictionary.set(slug, { slug, name, aliases: typeof entry === 'string' ? [] : (entry.aliases ?? []) });
    }
  }
  return dictionary;
}

export interface TitleAdditionPlan {
  titles: Array<{ slug: string; name: string }>;
  /** 辞書で slug を変えた作品。DB の from の行を to にする */
  renames: Array<{ from: string; to: string }>;
  /** 正規化済みの別名。titleSlug で作った (または改名した) 作品と結ぶ */
  titleAliases: Array<{ alias: string; titleSlug: string }>;
}

function resolveTitleId(snapshot: MasterSnapshot, slug: string): number | undefined {
  return snapshot.titleIdBySlug.get(slug) ?? snapshot.titleIdByAlias.get(normalizeAlias(slug));
}

/** DB の作品の id → slug */
function slugOfTitleId(snapshot: MasterSnapshot, id: number): string | undefined {
  for (const [slug, titleId] of snapshot.titleIdBySlug) if (titleId === id) return slug;
  return undefined;
}

/** 辞書の作品の slug の形の別名 → 作品。辞書の slug でもある別名と、2 つの作品にある別名は使わない */
function indexSlugAliases(dictionary: ReadonlyMap<string, DictionaryTitle>): Map<string, DictionaryTitle> {
  const index = new Map<string, DictionaryTitle>();
  const ambiguous = new Set<string>();
  for (const entry of dictionary.values()) {
    for (const alias of entry.aliases) {
      if (alias === entry.slug || !TITLE_SLUG_REGEX.test(alias) || dictionary.has(alias)) continue;
      const found = index.get(alias);
      if (found !== undefined && found !== entry) ambiguous.add(alias);
      else index.set(alias, entry);
    }
  }
  for (const alias of ambiguous) index.delete(alias);
  return index;
}

export function planTitleAdditions(
  articles: readonly ArticleEventData[],
  snapshot: MasterSnapshot,
  dictionary: ReadonlyMap<string, DictionaryTitle>,
): TitleAdditionPlan {
  const plan: TitleAdditionPlan = { titles: [], renames: [], titleAliases: [] };
  const added = new Set<string>();
  const usedAliases = new Set<string>();
  const slugAliases = indexSlugAliases(dictionary);

  for (const article of articles) {
    for (const slug of article.eventData.title_slugs) {
      if (resolveTitleId(snapshot, slug) !== undefined) continue;
      const entry = dictionary.get(slug) ?? slugAliases.get(slug);
      if (!entry || added.has(entry.slug)) continue;

      added.add(entry.slug);
      // 辞書の作品が DB にもうある時は、別名を DB の実際の slug の作品に結ぶ (DB では別名で当たり、slug が違うことがある)
      const existingId = resolveTitleId(snapshot, entry.slug);
      const titleSlug =
        existingId === undefined ? entry.slug : (slugOfTitleId(snapshot, existingId) ?? entry.slug);
      if (existingId === undefined) {
        const oldSlug = entry.aliases.find(
          // 旧い slug が今の辞書でほかの作品の slug でもある時は改名しない (その作品の行を奪わない)
          (alias) =>
            alias !== entry.slug &&
            TITLE_SLUG_REGEX.test(alias) &&
            !dictionary.has(alias) &&
            snapshot.titleIdBySlug.has(alias),
        );
        if (oldSlug !== undefined) plan.renames.push({ from: oldSlug, to: entry.slug });
        else plan.titles.push({ slug: entry.slug, name: entry.name });
      }
      for (const alias of [entry.name, ...entry.aliases].map(normalizeAlias)) {
        if (alias === '' || usedAliases.has(alias) || snapshot.titleIdByAlias.has(alias)) continue;
        usedAliases.add(alias);
        plan.titleAliases.push({ alias, titleSlug });
      }
    }
  }
  return plan;
}

/** 記事の title_media を作品 (DB の id) ごとに和集合にする。DB に無い作品の slug は飛ばす */
export function collectTitleMedia(
  articles: readonly ArticleEventData[],
  snapshot: MasterSnapshot,
): Map<number, TitleMedia[]> {
  const result = new Map<number, TitleMedia[]>();
  for (const article of articles) {
    for (const [slug, media] of Object.entries(article.eventData.title_media ?? {})) {
      const titleId = resolveTitleId(snapshot, slug);
      if (titleId === undefined) continue;
      const current = result.get(titleId) ?? [];
      result.set(titleId, [...current, ...media.filter((value) => !current.includes(value))]);
    }
  }
  return result;
}
