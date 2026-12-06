/**
 * Multi-category Vision API orchestrator.
 *
 * Calls one `IVisionApiService` per category (menu / goods / novelty) in
 * parallel via `Promise.allSettled` and merges the successes via
 * `mergeVisionResults`. Per-category errors do NOT short-circuit other
 * categories. Categories with no images, or outside `options.categories`,
 * are skipped (no API call) and reported in `perCategory[cat].skipped`.
 *
 * 「Coming Soon」の画像から品目を作ったカテゴリは、そのカテゴリの結果だけを捨てる
 * (`perCategory[cat].discarded`)。他のカテゴリの正しい品目は残す。
 */
import type {
  IVisionApiService,
  VisionApiTemplate,
  VisionExtractionCategory,
  VisionExtractionResult,
  VisionImage,
} from '@/lib/types/vision-api';
import { resolveVisionPrompt, VISION_CATEGORIES } from './category-prompt-resolver';
import { mergeVisionResults, type CategoryResults } from './merge-vision-results';
import { detectHallucination } from '@/lib/utils/vision-api-utils';
import { prepareVisionImages } from './prepare-vision-images';
import type { TokenUsage } from '@revolution/schemas/ai-provider-response';
import { visionUsageOf } from './vision-call-usage';
import { imageUrlsOfNumbers, labelVisionImages } from './image-label';

/**
 * Per-category image map. Designed as a structural subset of both
 * `content-generation.service.ts:CategoryImages` and
 * `category-image-extractor.service.ts:CategoryImages` so the orchestrator
 * accepts either without coupling to a specific producer.
 */
export interface MultiCategoryImageMap {
  menu: string[];
  goods: string[];
  novelty: string[];
}

export interface PerCategoryStatus {
  ok: boolean;
  /** Set when `ok === false`. Human-readable error message. */
  error?: string;
  /** Set when the category was intentionally skipped (e.g. no images). */
  skipped?: string;
  /** 呼んだが結果を捨てたとき (Coming Soon の画像から品目を作った) の理由 */
  discarded?: string;
}

/** One Vision call the model answered (its cost counts even when its items were discarded or it failed afterwards) */
export interface VisionCallRecord {
  category: VisionExtractionCategory;
  /** Absent when the provider reported no usage */
  usage?: TokenUsage;
  /** Images handed to the call (URLs) */
  imageCount: number;
  /** Parts sent to the model after tall images were split */
  partCount: number;
}

export interface MultiCategoryVisionResult {
  result: VisionExtractionResult;
  perCategory: Record<VisionExtractionCategory, PerCategoryStatus>;
  /** The calls the model answered, in category order. A failed call counts when its provider said what it spent */
  calls: VisionCallRecord[];
  /**
   * カテゴリごとの、Vision が品目を読んだ画像の URL (渡した順ではなく番号の順)。結果を使ったカテゴリ
   * (失敗・捨てた結果は除く) で、Templates に `image_label` がある時だけ入る
   */
  itemImages: Partial<Record<VisionExtractionCategory, string[]>>;
}

export interface MultiCategoryVisionOptions {
  /** Forwarded to `IVisionApiService.extractFromImages.maxRetries`. */
  maxRetries?: number;
  /** Forwarded to `IVisionApiService.extractFromImages.timeout` (ms). */
  timeout?: number;
  /** 読むカテゴリ (既定は 3 つとも)。HTML から書けなかった項目のカテゴリだけを渡す */
  categories?: readonly VisionExtractionCategory[];
  /** 画像の取得・分割 (既定は `prepareVisionImages`。テストで差し替える) */
  prepareImages?: (imageUrls: string[]) => Promise<VisionImage[]>;
}

/**
 * Run the Vision API once per category in parallel and merge the results.
 *
 * Categories with `images[cat].length === 0` are skipped without an API call.
 *
 * @param service Vision API service (concrete provider already chosen)
 * @param template YAML-loaded `VisionApiTemplate` (v1.2)
 * @param images per-category image URL arrays
 * @param options retry / timeout overrides forwarded to the service
 */
export async function callVisionApiForAllCategories(
  service: IVisionApiService,
  template: VisionApiTemplate,
  images: MultiCategoryImageMap,
  options: MultiCategoryVisionOptions = {},
): Promise<MultiCategoryVisionResult> {
  // 画像の用意 (取得・展開・分割) はカテゴリをまたいでも 1 つずつ行う。縦に長い画像は展開すると数百 MB になるため。
  // Vision の呼び出しは、そのカテゴリの画像が揃った時点で始める (呼び出しどうしは並列のまま)
  const prepare = options.prepareImages ?? prepareVisionImages;
  let queue: Promise<unknown> = Promise.resolve();
  const prepareInTurn = (imageUrls: string[]): Promise<VisionImage[]> => {
    const run = queue.then(() => prepare(imageUrls));
    queue = run.catch(() => undefined);
    return run;
  };

  const settled = await Promise.allSettled(
    VISION_CATEGORIES.map((category) =>
      options.categories && !options.categories.includes(category)
        ? Promise.resolve<CategoryCallResult>({ skipped: 'not needed' })
        : callOneCategory(service, template, category, images[category], prepareInTurn, options),
    ),
  );

  const perCategory: Record<VisionExtractionCategory, PerCategoryStatus> = {
    menu: { ok: false },
    goods: { ok: false },
    novelty: { ok: false },
  };
  const successful: CategoryResults = {};
  const calls: VisionCallRecord[] = [];
  const itemImages: MultiCategoryVisionResult['itemImages'] = {};

  settled.forEach((entry, idx) => {
    const category = VISION_CATEGORIES[idx];
    if (entry.status === 'fulfilled') {
      const { result, skipped, failed, imageCount, partCount, imageUrls } = entry.value;
      if (failed) {
        perCategory[category] = { ok: false, error: errorMessage(failed.error) };
        const usage = visionUsageOf(failed.error);
        if (usage) calls.push({ category, usage, imageCount: imageCount ?? 0, partCount: partCount ?? 0 });
        return;
      }
      perCategory[category] = skipped ? { ok: true, skipped } : { ok: true };
      if (result) {
        const usage = result.visionExtraction.metadata?.tokensUsed;
        calls.push({ category, ...(usage ? { usage } : {}), imageCount: imageCount ?? 0, partCount: partCount ?? 0 });
        const hallucination = detectHallucination(result);
        if (hallucination.detected) {
          perCategory[category] = { ok: true, discarded: hallucination.reason };
        } else {
          successful[category] = result;
          if (imageUrls) {
            itemImages[category] = imageUrlsOfNumbers(result.visionExtraction.metadata?.imagesWithItems ?? [], imageUrls);
          }
        }
      }
    } else {
      perCategory[category] = { ok: false, error: errorMessage(entry.reason) };
    }
  });

  const result = mergeVisionResults(successful, service.getProviderName());
  return { result, perCategory, calls, itemImages };
}

interface CategoryCallResult {
  result?: VisionExtractionResult;
  skipped?: string;
  /** The model call threw (the images were prepared). The error is kept so that what it spent is still counted */
  failed?: { error: unknown };
  imageCount?: number;
  partCount?: number;
  /** 見出しの番号 n の画像の URL は `imageUrls[n - 1]` (見出しを付けた時だけ) */
  imageUrls?: string[];
}

async function callOneCategory(
  service: IVisionApiService,
  template: VisionApiTemplate,
  category: VisionExtractionCategory,
  imageUrls: string[],
  prepareImages: (imageUrls: string[]) => Promise<VisionImage[]>,
  options: MultiCategoryVisionOptions,
): Promise<CategoryCallResult> {
  if (imageUrls.length === 0) {
    return { skipped: 'no images' };
  }
  const prepared = await prepareImages(imageUrls);
  if (prepared.length === 0) {
    return { skipped: 'images could not be fetched' };
  }
  // 番号は取得できた画像だけに振る (取得できなかった画像は Vision に見えないため)
  const labeled = template.image_label ? labelVisionImages(prepared, template.image_label) : undefined;
  const images = labeled?.images ?? prepared;
  const prompt = resolveVisionPrompt(template, category);
  const counts = {
    imageCount: imageUrls.length,
    partCount: images.length,
    ...(labeled ? { imageUrls: labeled.urls } : {}),
  };
  try {
    const result = await service.extractFromImages({
      images,
      prompt,
      category,
      maxRetries: options.maxRetries,
      timeout: options.timeout,
    });
    return { result, ...counts };
  } catch (error) {
    return { failed: { error }, ...counts };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
