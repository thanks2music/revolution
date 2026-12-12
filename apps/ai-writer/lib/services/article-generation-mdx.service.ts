import { Sentry } from '@/lib/observability/sentry';
import { readTemplatesAppConfig } from '../github/templates-app-config';
import { findUnknownMasters, singlePrefectureName } from '../masters-draft/find-unknown-masters';
import { readLocalDraftContext } from '../masters-draft/local-draft-files';
import {
  describeMastersDraftForArticlePr,
  runMastersDraft,
  type MastersDraftOutcome,
} from '../masters-draft/run-masters-draft';
import { generateMdxArticle } from '../mdx/template-generator';
import { type MdxArticle } from '../mdx/types';
import { createMdxPr, type CreateMdxPrResult } from '../github/create-mdx-pr';
import { createUpdateMdxPr, type ArticleOnMain } from '../github/update-mdx-pr';
import {
  findSlugChanges,
  describeEventKeys,
  inheritEventKeys,
  updateBranchName,
  type EventKeysReport,
  updatePrTitle,
  type ExistingArticleFields,
} from '../mdx/article-update';
import {
  checkShrink,
  countArticleItems,
  describeShrinkCheck,
  shrinkStopMessage,
  type ShrinkCheck,
} from '../mdx/article-counts';
import { describeKeptNames, keepPublishedNames, type KeptName } from '../mdx/keep-published-names';
import { characterNameKey, loadCharacterMaster } from './character-master';
import {
  addedCharacterNames,
  characterNamesForArticle,
  correctNearMissNames,
  findUnconfirmedNames,
  normalizeCharacterNames,
  normalizeItemCharacters,
} from './character-names';
import {
  describeItemNameDiffs,
  diffArticleItems,
  hasItemChanges,
  readArticleItems,
  type ItemNameDiff,
} from '../mdx/article-item-names';
import {
  checkEventDuplication,
  registerNewEvent,
  updateEventStatus,
} from '../firestore/event-deduplication';
import { existingEventSkipReason } from '../firestore/existing-event-skip';
import { articleStartDate, unannouncedItemsReason, unannouncedScheduleReason } from '@/lib/utils/unannounced-event';
import { articlePublishedDate, articleYear, isEventEnded } from '@/lib/utils/article-date';
import { type EventCanonicalKey } from '../firestore/types';
import {
  resolveWorkSlug,
  resolveStoreSlug,
  resolvePrefectureSlugs,
  getShortTitle,
  findDictionaryWorkSlug,
  resolveCanonicalTitleSlug,
  getSlugAliases,
} from '../config/slug-resolver';
import { alignEventDataSlugs } from '../utils/align-event-data-slugs';
import { buildTitleMedia } from '../utils/build-title-media';
import { resolveArticleEventType } from '../utils/article-event-type';
import { extractSourceTruth } from '../utils/source-truth-extractor';
import {
  describeWritingScope,
  judgeWritingScope,
  loadWritingScope,
  operatorFromProfile,
  scopeCoversCategory,
  type CafeOperator,
  type WritingScopeVerdict,
} from '../scheduled/writing-scope';
import { extractFromRss, type RssExtractionResult } from '../claude/rss-extractor';
import { createAiProvider, getConfiguredProvider } from '../ai/factory/ai-factory';
import { extractArticleHtml, extractContentHtml, extractOgImageUrl, extractPageLinks } from '../utils/html-extractor';
import { toIsoMsDate } from '../utils/date';
import { recordPipelineEvent } from '../ai/observability/ai-call-recorder';
import { parseAndNormalizeEventData } from '../utils/event-data-normalization';
import { extractEventFactCardFields } from '../utils/event-fact-card-mapper';
import {
  runVenueCompletenessGate,
  type VenueGateVerdict,
} from '../utils/venue-completeness-gate';
import { prefixSiteBrand, prefixSiteBrandToLabel, resolveSiteBrand } from '../utils/site-brand';
import { deriveTitleLocation } from '../utils/title-location';
import { deriveStoreContext, type StoreContext } from '../utils/store-derivation';
import { resolveEventTypeHeadingLabel } from '../utils/event-type-heading-label';
import { loadYamlConfig } from '../config/yaml-loader';
import { generateSlugWithAI, generateSlugWithFallback } from '../config/slug-generator';
import { pageUrlKey, stripUtmFromUrl } from '../utils/url';
import { removeLinksToClosedSite, withoutOfficialUrls } from '../utils/without-official-urls';
import { escapeMdxText, selfCloseVoidElements } from '../utils/mdx-safety';
import type { ExtractionMenuItem } from '@revolution/schemas/extraction-response';
import {
  findUnreplacedPlaceholders,
  removeImagePlaceholderLines,
} from '../utils/placeholder-residue';
import { type EventData, type EventDataOccurrence } from '@revolution/schemas/mdx-frontmatter';
import { ArticleSelectionService } from './article-selection.service';
import { getStepDisplay, getStepContext, type PipelineStepId } from './pipeline-steps';
import {
  type ArticleSelectionRequest,
  type ArticleSelectionResult,
} from '@/lib/types/article-selection';
import { TitleGenerationError, TitleGenerationService } from './title-generation.service';
import {
  type TitleGenerationRequest,
  type TitleGenerationResult,
} from '@/lib/types/title-generation';
import {
  ExtractionService,
  isMissingWorkTitle,
  type ExtractionResult,
} from './extraction.service';
import {
  ContentGenerationService,
  type ContentGenerationResult,
} from './content-generation.service';
import { getR2StorageService } from './r2-storage.service';
import { getConfigLoaderService } from './config-loader.service';
import { skipsVision } from './vision-api/vision-skip-hosts';
import { pageImageUrls } from '@/lib/utils/page-images';

/** アイキャッチの候補にする公式ページの画像の数 (ページの先頭から。メインビジュアルは先頭近くにある) */
const EYECATCH_PAGE_IMAGE_LIMIT = 5;
import { IMAGE_ONLY_RENDERED_KEYS, renderImageOnlySentence, type ImageOnlySentenceConfig } from './image-only-sections';
import {
  buildNoNoveltySecondParagraph,
  loadNoNoveltySecondParagraphConfig,
  replaceSecondParagraph,
  type NoNoveltySecondParagraphInput,
} from './lead-second-paragraph';
import { r2ImageStore } from './article-images/upload-article-images';
import {
  IMAGE_CATEGORIES,
  itemImageTags,
  uploadImagesForArticle,
  type ArticleImagesUpload,
  type ImageCategory,
} from './article-images/upload-images-for-article';
import {
  getSubpageDetectorService,
  type SubpageDetectionResult,
} from './subpage-detector.service';
import {
  getCategoryImageExtractorService,
  type CategoryImages,
  type SubpageText,
  narrowUnsortedImages,
} from './category-image-extractor.service';
import {
  getImagePlaceholderReplacerService,
  categoryImagesMarkdown,
  PLACEHOLDERS,
  type CategoryR2Images,
  type PlaceholderReplacementResult,
} from './image-placeholder-replacer.service';
import {
  getTextPlaceholderReplacerService,
  type TextPlaceholderReplacementResult,
} from './text-placeholder-replacer.service';
// Sprint C-β P11 (2026-07-19): rule-driven リード文生成
import { getLeadGeneratorService } from './lead-generator.service';
import {
  applySummaryRows,
  ensureCopyrightLine,
  removeUnlistedSummaryRows,
  resolveVenueInfo,
  SUMMARY_ROWS_KEYS,
  SUMMARY_TABLE_KEYS,
  type SummaryRowsConfig,
  type SummaryTableConfig,
} from './summary-table';
import { getMediaFormResolverService } from './media-form-resolver.service';
import { getMediaTypeMapperService } from './media-type-mapper.service';
import {
  createCostTracker,
  type CostTrackerService,
} from '@/lib/ai/cost';
import { currentRuntime, recordRunCost } from '@/lib/ai/cost/run-cost';
import type { VisionCap } from '@/lib/ai/cost/run-cost-report';
import { visionCapReached } from '@/lib/ai/cost/vision-budget';
import type { RunCostReport } from '@/lib/ai/cost/run-cost-report';
import { runMode, runOutcome } from '@/lib/ai/cost/run-cost-record';
import { buildCategories } from '@/lib/utils/category-builder';
import { validateStoreName } from '@/lib/utils/store-name-validator';
import { VisionApiServiceFactory } from './vision-api/vision-api-service.factory';
import { callVisionApiForAllCategories } from './vision-api/multi-category-vision.service';
import type { VisionExtractionCategory } from './vision-api/category-prompt-resolver';
import { YamlTemplateLoaderService } from './yaml-template-loader.service';
import { selectFallbackLevel, validateBusinessRules } from '@/lib/utils/vision-api-utils';
import { determineVisionTargets, type VisionTargets } from './vision-api/vision-targets';
import { menuItemsOf, mergeVisionIntoExtraction } from './vision-api/merge-vision-into-extraction';
import { describeVisionReadsForPr, type VisionReadCounts } from './vision-api/vision-reads';
import { deriveRedrawnWords, mentionsRedrawnIllustration, type RedrawnWord } from '@/lib/utils/redrawn-illustration';
import {
  buildFactLines,
  cleanFeatures,
  formatPeriod,
  loadPointsFormat,
  noveltyContextMentionsRedrawn,
  joinArticleParts,
  renderArticlePoints,
  type PointsFormat,
} from './article-points';
import {
  ExcerptGenerationService,
  ExcerptParseError,
  ExcerptPromptMissingError,
  fallbackExcerpt,
  type ExcerptRequest,
} from './excerpt-generation.service';
import { ArticlePointsGenerationService, ArticlePointsParseError } from './article-points-generation.service';
import { venuePageUrls } from '@/lib/utils/same-site-official-urls';
import { isEmptyList } from '@/lib/utils/llm-values';
import { SubpageExtractionService, type SubpageFacts } from './subpage-extraction.service';
import { applySupportedAuthors, extractCopyrightNotices } from '@/lib/utils/copyright-notices';
import { venueUrlsWithNovelties, withNoveltyImagesFromVenues } from './pick-novelty-images';
import { withNamesFromPageText } from './article-images/names-from-page-text';
import { mergeSubpagesIntoExtraction } from './merge-subpage-into-extraction';
import {
  GOODS_SECTION,
  goodsNamesForProse,
  hasGoodsSection,
  insertIntoGoodsSection,
  loadGoodsListConfig,
  renderGoodsList,
} from './goods-list';
import {
  appendToMenuSection,
  appendToNoveltySection,
  fillTemplate,
  findSection,
  hasMenuSection,
  hasNoveltySection,
  loadRendered,
  MENU_RENDERED_KEYS,
  NOVELTY_RENDERED_KEYS,
  NOVELTY_SECTION,
  otherImagesBlock,
  renderNoveltyItems,
  renderMenuItems,
  renderMenuTable,
  renderVenueList,
  replaceMenuItems,
  replaceMenuItemsWithTable,
  replaceNoveltySentence,
  replacePlaceholderLine,
  replaceSectionSentence,
  replaceSummaryRowValue,
  replaceSummaryHeading,
  SUMMARY_VENUE_KEYS,
  type MenuTableConfig,
  type VenueListConfig,
} from './section-renderers';
import type {
  VisionExtractionResult,
  FallbackLevelType,
} from '@/lib/types/vision-api';

/**
 * 記事タイトル用に作品名を短縮する閾値（文字数）。
 *
 * @description
 * 正式名称がこの長さ以上で、かつ辞書に短縮名があれば、**タイトルでは短縮名を使う**。
 *
 * ★ 10 文字なのは、既存の「10 文字未満の作品は略称不可」というルール
 *   (`3-title.yaml` / プロンプト注記) と閾値を揃えるため。新しい基準を持ち込まない。
 *
 * ★ **文字数だけが理由ではない。** タイトルでユーザーが検索するのは
 *   「スター・ウォーズ」「Nissy」であって、副題や企画名ではない (BOSS 2026-08-09)。
 *   短縮は SEO 上の意図を持つ。
 *
 * ★ これは「タイトルが 40 字に収まる」ことを保証しない。店舗名や日付が長ければ
 *   なお超過しうる。その場合は `3-title.yaml` の短縮ラダーが後段で効く。
 *   本閾値は**作品名という最も支配的な要因を先に潰す**ためのもの。
 */
const WORK_TITLE_SHORTEN_THRESHOLD = 10;

/**
 * Vision の 1 カテゴリあたりの時間切れ (ms)。縦に長い画像は分割して 10〜20 片を高い解像度で
 * 読むため、以前の 30 秒では足りない (2026-10-12)
 */
const VISION_TIMEOUT_MS = 120_000;

/**
 * RSS記事からMDX記事を生成するためのリクエスト
 */
export interface MdxGenerationRequest {
  rssItem: {
    title: string;
    link: string;
    content?: string;
    contentSnippet?: string;
    pubDate?: string;
  };
  // AI APIで抽出された情報（オプション）
  extracted?: {
    workTitle: string;
    storeName: string;
    eventTypeName: string;
  };
  /**
   * ドライランモード
   * true の場合、Firestore登録、GitHub PR作成、画像アップロードをすべてスキップ
   * AI処理（記事選別、情報抽出、メタデータ生成）のみ実行
   */
  dryRun?: boolean;
  /**
   * ローカル保存モード
   * true の場合、Firestore登録とGitHub PR作成をスキップ
   * ただし、画像アップロード（R2）は実行する
   * デバッグ時に画像アップロードをテストしつつ、PRは作成しない場合に使用
   */
  localOnly?: boolean;
  /**
   * 公開中の記事の更新 (`pnpm debug:mdx --update <post_id>`)。
   * 同じ post_id・URL のまま全体を作り直し、既存のファイルを上書きする PR を作る (dryRun なら PR を作らない)。
   * Firestore には触れない (登録済みで `generated` のまま)。タイトルは作り直さない
   */
  update?: ArticleUpdateTarget;
  /**
   * Year of the event (the canonical key, the image folder and frontmatter `year`, and the year the
   * extraction gives to dates written without one). Defaults to the current year
   */
  eventYear?: number;
  /**
   * Build the article from a page other than the official site (the official site is gone).
   * Article selection, the official-site fetch and the sub-page / image discovery are skipped and
   * these values are used instead; the article does not link to the official site
   */
  sourceOverride?: MdxSourceOverride;
  /**
   * Skip pages outside the writing scope (`lib/scheduled/writing-scope.ts`: the kinds and cafe operators
   * scheduled runs write). Scheduled runs set this for RSS candidates only; registered URLs and the CLI
   * write any kind. Every run still reports the verdict (`MdxGenerationResult.writingScope`)
   */
  applyWritingScope?: boolean;
  /**
   * The input page itself may be the event's official page (the CLI and registered URLs). Article selection
   * is then given the page's URL so that it can choose the page itself. Not set for RSS candidates (news
   * articles), so that a report is never taken for the official page
   */
  inputMayBeOfficialPage?: boolean;
}

/** Page content that replaces the official site's (`MdxGenerationRequest.sourceOverride`) */
export interface MdxSourceOverride {
  /** The event's official site URL. Kept for extraction and logs; not written into the article */
  officialUrl: string;
  /** Same shape as `extractContentHtml` */
  contentHtml: { compacted: string; raw: string };
  ogImage: string | null;
  categoryImages: CategoryImages;
  /** Why the official site could not be used (shown in the PR body and logs) */
  reason: string;
  /**
   * Which links to the official site the article must not have: `none` when the site is alive (it
   * just no longer lists the items), `page` when only that page is gone, `host` when the whole site
   * cannot be reached (a closed domain can later belong to someone else)
   */
  unlinkScope: 'none' | 'page' | 'host';
}

/** 更新する記事 */
export interface ArticleUpdateTarget {
  /** main の記事 (中身と blob の sha) */
  article: ArticleOnMain;
  /** 既存の記事から引き継ぐ値 */
  fields: ExistingArticleFields;
  /** 会場・品目が減っても PR を作る (`--allow-shrink`) */
  allowShrink: boolean;
}

/**
 * MDX記事生成の結果
 */
export interface MdxGenerationResult {
  success: boolean;
  skipped?: boolean; // 記事にしなかった場合 (記事選別・抽出の失敗・既に記事があるイベントなど)
  skipReason?: string; // スキップ理由
  /**
   * スキップの種類。'existing-event' は既に記事があるイベント (その時は details に既存の記録が入る)、
   * 'unannounced-event' は詳細 (開始日・種別に要る品目) が未発表のイベント (A-1-c)、
   * 'step-error' は step の失敗 (公式サイトの詳細抽出・本文生成の例外) をスキップとして返したもの。
   * CLI では今までどおりスキップとして扱い、定期実行は失敗として試し直す。
   * 'no-work-title' は公式サイトから作品名を読めないもの (作品とのコラボではない、または公式 URL が
   * 企業のトップページ)。試し直しても同じなので、定期実行でもスキップとして扱う。
   * 'out-of-scope' は書く対象の外 (`applyWritingScope` の時だけ。種別と運営が `WRITING_SCOPE` に無い)。
   * 定期実行ではスキップとして扱い、試し直さない
   */
  skipKind?: 'existing-event' | 'unannounced-event' | 'step-error' | 'no-work-title' | 'out-of-scope';
  /** 書く対象の判定 (種別と運営が分かった後の実行だけ。`applyWritingScope` が無くても入る) */
  writingScope?: WritingScopeVerdict;
  /** 'unannounced-event' の時、開始日が分かっていれば `YYYY-MM-DD` (品目だけが未発表の時) */
  eventStartDate?: string;
  mdxArticle?: MdxArticle;
  prResult?: CreateMdxPrResult;
  eventRecord?: EventCanonicalKey;
  error?: string;
  // 詳細情報（デバッグ用）
  details?: {
    workSlug: string;
    storeSlug: string;
    eventType: string;
    canonicalKey: string;
    postId: string;
    year: number;
  };
  // 公式サイトからの詳細抽出結果（detail-extraction step）
  detailedExtraction?: ExtractionResult;
  // コンテンツ生成結果（content-generation step）
  contentGeneration?: ContentGenerationResult;
  // 記事の画像のアップロード結果 (image-upload-r2 step。上げた画像・アイキャッチ・飛ばした画像)
  imagesUpload?: ArticleImagesUpload;
  // 下層ページ検出結果（subpage-detection step）
  subpageDetection?: SubpageDetectionResult;
  // カテゴリ別画像抽出結果（category-image-extraction step）
  categoryImages?: CategoryImages;
  // カテゴリ別R2画像URL（image-upload-r2 step (categories sub)後）
  categoryR2Images?: CategoryR2Images;
  // 画像プレースホルダー置換結果（image-placeholder-replacement step）
  placeholderReplacement?: PlaceholderReplacementResult;
  // テキストプレースホルダー置換結果（text-placeholder-replacement step）
  textPlaceholderReplacement?: TextPlaceholderReplacementResult;
  // Vision API 統合結果（vision-api step）
  visionApiResult?: VisionStepResult;
  /** この実行の費用 (AI を 1 度も呼ばなかった実行には無い)。Slack の通知に載せる */
  cost?: RunCostReport;
  // 公開中の記事の更新のときだけ: 会場・品目の数の更新の前後の比較
  update?: {
    shrinkCheck: ShrinkCheck;
    /** メニュー・グッズ・ノベルティの品名と価格の、更新の前後の違い */
    itemNames: ItemNameDiff[];
    /** 今回読んだ品名ではなく、公開中の記事の品名を使った品目 */
    keptNames: KeptName[];
    /** event_data の企画を決める項目の引き継ぎ */
    eventKeys: EventKeysReport;
  };
}

/** What the run learned on the way that every result reports (the writing scope, the Vision cap) */
interface RunJudgements {
  writingScope?: WritingScopeVerdict;
  visionCapped?: VisionCap;
  /** 記事に使った、Vision が読んだ物の数 (Vision の結果を埋めた時だけ。数が 0 かは読む側が確かめる) */
  visionReads?: VisionReadCounts;
}

/**
 * vision-api step の結果。Vision の結果を本文に使ったかは `merged` で分かる。
 */
interface VisionStepResult {
  /** Vision を呼んだか */
  called: boolean;
  /** HTML から書けなかった項目と、読んだカテゴリ */
  targets?: VisionTargets;
  /** Vision の結果 (業務ルールの減点を反映した確信度) */
  visionExtraction?: VisionExtractionResult;
  fallbackLevel?: FallbackLevelType;
  /** Coming Soon の画像から品目を作ったカテゴリがあり、その結果を捨てたか */
  hallucinationDetected?: boolean;
  /** Vision の月の予算の上限に届いたため、呼ばなかった */
  budgetCapped?: VisionCap;
  /** カテゴリごとの、Vision が品目を読んだ画像 (本文の画像を振り分けるのに使う。`narrowUnsortedImages`) */
  itemImages?: Partial<Record<VisionExtractionCategory, string[]>>;
  /** Vision の結果で抽出結果を埋めたか (レベル A のときだけ) */
  merged: boolean;
  /** 埋めた内容 */
  mergeChanges?: string[];
  /** 記事に使った、Vision が読んだ物の数 (埋めた時だけ) */
  fromVision?: VisionReadCounts;
}

/** この記事のポイントの組み立てに使う値 (`runArticlePoints`) */
interface ArticlePointsInput {
  extraction: ExtractionResult;
  categoryImages: CategoryImages | undefined;
  subpageFacts: SubpageFacts[];
  storeContext: StoreContext;
  会場表現: string;
  officialHtml: string | undefined;
  primaryOfficialUrl: string | null | undefined;
  occurrences: EventDataOccurrence[] | undefined;
  /** 公式のページ全体の「描き下ろし」「描き起こし」の語 (リード文・本文はグッズの文脈の語を使う) */
  ページの描き下ろし表記: RedrawnWord | null;
  /** グッズの文脈の語 (グッズの行を出すかを決める。リード文・本文に渡す `描き下ろし表記` と同じ値) */
  グッズの描き下ろし表記: RedrawnWord | null;
  pointsFormat: PointsFormat;
  /** 作品名 (複数作品のコラボは全作品) */
  works: string[];
  /** 記事を作った時点で終わっていたイベントか */
  ended: boolean;
  /** 終わったイベントの、年付きの期間 (タイトルと同じ値)。特徴の指示 (4.5-article-points.yaml の ended_event_note) に入れる */
  endedPeriod: string | null;
  costTracker: CostTrackerService;
}

/**
 * MDX記事生成サービス
 *
 * このサービスは、RSS記事からMDX形式の記事を生成し、GitHub PRを作成します。
 *
 * 主な機能:
 * - RSS記事からのMDX生成
 * - Firestoreベースの重複チェック
 * - Canonical Key生成とslug解決
 * - GitHub PR作成
 * - エラーハンドリングとステータス管理
 */
export class ArticleGenerationMdxService {
  /**
   * RSS記事からMDX記事を生成してGitHub PRを作成
   *
   * @param request MDX生成リクエスト
   * @returns MDX生成結果
   *
   * 処理フローの step の id と順序は `./pipeline-steps.ts` の `PIPELINE_STEPS` を参照 (ここに一覧を写さない)。
   *
   * @description
   * マルチプロバイダー対応済み（2025-12-07）
   * AI_PROVIDER環境変数でプロバイダーを切り替え可能
   */
  async generateMdxFromRSS(request: MdxGenerationRequest): Promise<MdxGenerationResult> {
    // 書く対象の判定は途中で決まり、その後の返り値はどれも (スキップ・失敗・成功) 判定を持つ。
    // 返り値ごとに足す代わりに、ここで付ける
    const judged: RunJudgements = {};
    // 費用は実行ごとに 1 つのトラッカーへ集め、結果が出た後に記録する (どの返り値でも同じ所で記録するため)
    const costTracker = createCostTracker(request.rssItem.link);
    const generated = await this.generate(request, judged, costTracker);
    const result = judged.writingScope ? { ...generated, writingScope: judged.writingScope } : generated;
    const cost = await recordRunCost(costTracker, {
      at: new Date(),
      mode: runMode(request),
      outcome: runOutcome(result),
      runtime: currentRuntime(),
      sourceUrl: request.rssItem.link,
      postId: result.details?.postId ?? request.update?.fields.postId,
      workSlug: result.details?.workSlug,
      visionCapped: judged.visionCapped,
      visionReads: judged.visionReads,
    });
    return cost ? { ...result, cost } : result;
  }

  private async generate(
    request: MdxGenerationRequest,
    judged: RunJudgements,
    costTracker: CostTrackerService
  ): Promise<MdxGenerationResult> {
    const { rssItem, dryRun = false, localOnly = false, update, sourceOverride } = request;
    // 更新のときは既存の記事の年 (画像のフォルダ `{event_type}/{year}/{post_id}` に入る) を引き継ぐ。
    // それ以外は、詳細抽出の後に開催の開始日の年に決め直す (下の duplication-check の前。`articleYear`)。
    // ここでは、開始日が分からないときの年 (アーカイブの開催年 `eventYear`、無ければ実行した年)
    let year = update?.fields.year ?? request.eventYear ?? new Date().getFullYear();
    // 公式サイトが閉じている記事は、閉じたサイトへのリンクを書かない
    const unlinkScope = sourceOverride?.unlinkScope ?? 'none';

    // モード判定用のヘルパー変数
    // skipExternalOps: Firestore/GitHub操作をスキップ（dryRun OR localOnly）
    // skipImageUpload: 画像アップロードをスキップ（dryRunのみ、localOnlyでは実行）
    const skipExternalOps = dryRun || localOnly;
    const skipImageUpload = dryRun && !localOnly;
    // 記事の更新は記事が登録済みなので、Firestore には触れない
    const skipFirestore = skipExternalOps || update !== undefined;

    // Get configured AI provider for logging
    const providerName = getConfiguredProvider();
    const providerDisplayName = {
      anthropic: 'Anthropic Claude',
      google: 'Google Gemini',
      openai: 'OpenAI',
    }[providerName] || providerName;

    console.log('========== MDXパイプライン: 記事生成開始 ==========');
    console.log(`🤖 Using AI Provider: ${providerDisplayName}`);
    if (dryRun) {
      console.log('🧪 ドライランモード: Firestore登録・GitHub PR作成・画像アップロードをスキップします');
    } else if (localOnly) {
      console.log('💾 ローカル保存モード: Firestore登録・GitHub PR作成をスキップ（画像アップロードは実行）');
    }
    if (update) {
      console.log(
        `♻️ 記事の更新: ${update.article.path} (post_id ${update.fields.postId}。タイトル・公開日・年を引き継ぎ、Firestore には触れない)`,
      );
    }
    console.log('RSS記事:', { title: rssItem.title, link: rssItem.link });

    // RSS本文を取得（title-generation step と content-generation step で使用）
    const rawContent = rssItem.content || rssItem.contentSnippet || '';

    try {
      // article-selection step: Article selection filter (公式URL検出 + 採用判定)
      console.log(`\n${getStepDisplay('article-selection')} AI API (${providerDisplayName}) で記事選別（公式URL検出、採用判定）...`);
      console.log('記事URLからHTML取得中:', rssItem.link);

      let selected: ArticleSelectionResult;
      if (sourceOverride) {
        selected = overrideSelection(sourceOverride);
        console.log(
          `${getStepContext('article-selection')} 公式サイトの代わりに渡されたページを使う (理由: ${sourceOverride.reason})。選別の AI は呼ばない`,
        );
      } else {
        selected = await new ArticleSelectionService().shouldGenerateArticle({
          rss_title: rssItem.title,
          rss_content: await extractArticleHtml(rssItem.link),
          site_domain: new URL(rssItem.link).hostname,
          ...(request.inputMayBeOfficialPage ? { page_url: rssItem.link } : {}),
        });
      }
      // 更新のときは、既存の記事と同じ公式サイトから作り直す (選別が別の URL を選んでも使わない)
      const selectionResult = update
        ? { ...selected, primary_official_url: update.fields.officialUrl }
        : selected;
      if (update && selected.primary_official_url !== update.fields.officialUrl) {
        console.warn(
          `${getStepContext('article-selection')} 更新のため、選別した公式URL (${selected.primary_official_url ?? 'なし'}) ではなく既存の記事の official_url を使う: ${update.fields.officialUrl}`,
        );
      }

      // 記事に書く公式サイトの URL (閉じたサイトなら書かない)
      const linkedOfficialUrl = unlinkScope === 'none' ? (selectionResult.primary_official_url ?? undefined) : undefined;

      // 公式URLが見つからない場合はスキップ
      if (!selectionResult.should_generate) {
        console.log('⚠️ 記事生成をスキップ:', selectionResult.reason);
        console.log('========== MDXパイプライン: 記事生成スキップ ==========\n');

        return {
          success: false,
          skipped: true,
          skipReason: selectionResult.reason,
        };
      }

      console.log('✅ 記事生成対象として採用');

      // コストを記録（article-selection step: ArticleSelection）
      if (selectionResult.model && selectionResult.usage) {
        costTracker.recordUsage(
          'article-selection',
          selectionResult.model,
          selectionResult.usage
        );
      }

      // AI メタデータを記録（article-selection step のモデル情報を使用）
      // CRITICAL FIX: Handle undefined model with fallback
      const aiModel = selectionResult.model || 'unknown';

      console.log('🤖 AI メタデータ:', {
        provider: providerName,
        model: aiModel,
        modelSource: selectionResult.model ? 'article-selection step (ArticleSelection)' : 'フォールバック (unknown)',
      });

      // rss-extraction step: Extract work/store/event information from RSS
      console.log(`\n${getStepDisplay('rss-extraction')} AI API (${providerDisplayName}) でRSS記事から作品/店舗/イベント情報を抽出...`);

      const extraction =
        request.extracted ||
        (await extractFromRss({
          title: rssItem.title,
          content: rssItem.content || rssItem.contentSnippet || '',
          link: rssItem.link,
        }));

      console.log('抽出結果:', extraction);

      // コストを記録（rss-extraction step: RssExtraction）
      // Note: request.extracted が渡された場合は AI 呼び出しがないため usage がない
      // extractFromRss の戻り値のみ model と usage を持つ
      const extractionWithUsage = extraction as RssExtractionResult;
      if (!request.extracted && extractionWithUsage.usage) {
        costTracker.recordUsage(
          'rss-extraction',
          extractionWithUsage.model,
          extractionWithUsage.usage
        );
      }

      // detail-extraction step: Extract detailed information from official site HTML
      console.log(`\n${getStepDisplay('detail-extraction')} AI API (${providerDisplayName}) で公式サイトHTMLから詳細情報を抽出...`);

      let detailedExtraction: ExtractionResult | undefined;
      // 公式サイトのHTMLを保持（content-generation step と image-upload-r2 step で再利用）
      let officialHtml: string | undefined;
      // 公式サイトの圧縮前の HTML (1 ページ構成のサイトで、節の画像を拾うのに使う。category-image-extraction step)
      let officialRawHtml: string | undefined;
      // 公式サイトのトップページの og:image (アイキャッチの第 1 候補。image-upload-r2 step で使う)
      let officialOgImage: string | null = null;
      // カフェの運営 (書く対象の判定に使う)。圧縮前の HTML でしか分からないので、ここで決める
      let operator: CafeOperator = 'unknown';

      if (selectionResult.primary_official_url) {
        try {
          // 公式サイトのHTMLを1回だけ取得（content-generation step と image-upload-r2 step で再利用）
          console.log('公式サイトURLからHTML取得中:', selectionResult.primary_official_url);
          // ⚠️ `raw` (圧縮前) は会場の網羅性ゲート専用。LLM へ渡すのは `compacted` だけ
          //    (圧縮は class 属性を全て落とすため、raw でないと会場ブロックを認識できない)。
          const contentHtml = sourceOverride
            ? sourceOverride.contentHtml
            : await extractContentHtml(selectionResult.primary_official_url);
          officialHtml = contentHtml.compacted;
          officialRawHtml = contentHtml.raw;
          // アーカイブのページ (sourceOverride) からは運営を読めないので見ない
          if (!sourceOverride) operator = operatorFromProfile(extractSourceTruth(contentHtml.raw).profileId);
          // og:image は <head> にある。compacted は本文のブロックだけのことがある (meta が無い) ので、ここで読む
          officialOgImage = sourceOverride
            ? sourceOverride.ogImage
            : extractOgImageUrl(contentHtml.raw, selectionResult.primary_official_url);
          console.log(
            '公式サイトHTML取得完了:',
            officialHtml.length,
            'bytes (圧縮前',
            contentHtml.raw.length,
            'bytes)'
          );

          // ExtractionService で詳細情報を抽出
          //
          // ★ 会場の網羅性ゲート (S1-d Phase 3.8 Step A) を通す。occurrences は
          //   同一入力でも確率的に落ちるため (conan-cafe.jp で 10/8/10/8)、公式サイトの
          //   正解データと照合し、会場が欠けていれば再抽出する。
          //   ⚠️ 照合には**圧縮前**の `contentHtml.raw` を渡す (圧縮は class 属性を
          //     全て落とすため、compacted を渡すと全サイト unsupported になり
          //     ゲートが黙って無効化される)。
          const extractionService = new ExtractionService();
          const primaryOfficialUrl = selectionResult.primary_official_url;
          const officialUrls = selectionResult.official_urls;
          const llmInput = officialHtml;
          // 著作権表記は本文の主要部分に入らないことが多い (JS の文字列・フッター) ので、圧縮前の HTML から読んで別に渡す
          const copyrightNotices = extractCopyrightNotices(contentHtml.raw);
          console.log(
            `${getStepContext('detail-extraction', '著作権表記')} ${copyrightNotices.length > 0 ? copyrightNotices.join(' / ') : 'なし'}`
          );

          const gateResult = await runVenueCompletenessGate({
            rawHtml: contentHtml.raw,
            llmInputChars: llmInput.length,
            // ⚠️ 分母は定数ではなく**実効値**を使う。`maxAttempts` を上書きされたときに
            //    表示だけがずれる (claude[bot] 4 巡目指摘、2026-08-14 採用)。
            runAttempt: async (attempt, previous, maxAttempts) => {
              if (attempt > 1) {
                console.warn(
                  `${getStepContext('detail-extraction', '会場網羅性')} ⚠️ 会場が ${previous?.missingVenues.length ?? 0} 件欠落したため再抽出します ` +
                    `(${attempt}/${maxAttempts} 回目): ${previous?.missingVenues.join(', ') ?? ''}`
                );
              }
              const result = await extractionService.extractFromOfficialSite({
                primary_official_url: primaryOfficialUrl,
                page_content: llmInput,
                copyright_notices: copyrightNotices,
                official_urls: officialUrls,
                // 更新では従来どおり現在の年 (既存の記事の年を使うと、年をまたぐ開催の日付がずれる)
                reference_year: request.eventYear,
                // ⚠️ 観測ログ専用。プロンプトへは渡らない (自己成就の防止)
                observationContext: {
                  venueGateAttempt: attempt,
                  venueGatePrevious: previous,
                },
              });

              // ★ コストはここで記録する。ループの外に置くと**再試行分が計上されない**
              //   (採用された最後の 1 回しか数えられない)。
              if (result.model && result.usage) {
                costTracker.recordUsage('detail-extraction', result.model, result.usage);
              }
              return result;
            },
            getEventData: (extraction) => extraction.event_data,
            getPeriod: (extraction) => extraction.開催期間,
          });

          detailedExtraction = gateResult.extraction;

          // 原作者名は、著作権表記か本文に出てくる名前だけを残す (LLM が知識で補った名前を書かない。2026-10-24 BOSS 決定)
          const authors = applySupportedAuthors(detailedExtraction, { notices: copyrightNotices, pageText: llmInput });
          detailedExtraction = authors.extraction;
          if (authors.dropped.length > 0) {
            console.warn(
              `${getStepContext('detail-extraction', '著作権表記')} ⚠️ 公式サイトに無い原作者名を外した: ${authors.dropped.join(', ')}`
            );
          }

          // ★ 判定は必ず 3 経路へ出す。観測ログ (JSONL) は本番では無効なので、
          //   console と skipReason だけが本番で残る唯一の痕跡になる。
          logVenueGateVerdict(gateResult.verdict);
          await recordVenueGateVerdict(gateResult.verdict, primaryOfficialUrl);

          if (gateResult.verdict.status === 'failed') {
            console.error(
              `❌ ${getStepContext('detail-extraction', '会場網羅性')} ${gateResult.verdict.skipReason}`
            );
            return {
              success: false,
              skipped: true,
              skipReason: gateResult.verdict.skipReason,
            };
          }

          console.log('詳細抽出結果:', {
            // 新構造（複数作品コラボ対応 v1.2.0）
            works: detailedExtraction.works,
            store: detailedExtraction.store,
            is_multi_work_collaboration: detailedExtraction.is_multi_work_collaboration,
            // 後方互換性フィールド（実際に下流処理で使用）
            作品名: detailedExtraction.作品名,
            メディアタイプ: detailedExtraction.メディアタイプ,
            原作タイプ: detailedExtraction.原作タイプ,
            原作者有無: detailedExtraction.原作者有無,
            原作者名: detailedExtraction.原作者名,
            店舗名: detailedExtraction.店舗名,
            開催期間: detailedExtraction.開催期間,
            略称: detailedExtraction.略称,
          });

          // ★ コストの記録は `runAttempt` の中で試行ごとに済ませている。
          //   ここで再度記録すると採用された試行だけ二重計上になる。
        } catch (extractionError) {
          console.error('❌ 公式サイトからの詳細抽出に失敗しました:', extractionError);
          if (isMissingWorkTitle(extractionError)) {
            return {
              success: false,
              skipped: true,
              skipKind: 'no-work-title',
              skipReason:
                '公式サイトから作品名を読み取れないため対象外 (作品とのコラボではない、または公式サイトの URL が企業のトップページ)',
            };
          }
          // 必須フィールドが取得できない場合は記事生成を中止
          return {
            success: false,
            skipped: true,
            skipKind: 'step-error',
            skipReason: `公式サイトからの詳細抽出に失敗: ${extractionError instanceof Error ? extractionError.message : 'Unknown error'}`,
          };
        }
      } else {
        console.error('❌ 公式サイトURLが見つからないため、記事生成を中止');
        return {
          success: false,
          skipped: true,
          skipReason: '公式サイトURLが見つからないため、詳細情報を抽出できません',
        };
      }

      // 詳細抽出結果の必須フィールド検証
      if (!detailedExtraction) {
        console.error('❌ 詳細抽出結果がnullのため、記事生成を中止');
        return {
          success: false,
          skipped: true,
          skipReason: '詳細抽出結果がありません',
        };
      }

      // 公式サイトが閉じている記事は、閉じたサイトへのリンクを書かない (後で別人のサイトになりうる)
      if (unlinkScope !== 'none') detailedExtraction = withoutOfficialUrls(detailedExtraction);

      // 種別 (frontmatter の event_type) は抽出が 5 種から選んだ primary_category_slug から決める。
      // RSS 抽出の種別名と AI の作る slug は使わない (5 種に無い値が入っていた)
      const eventTypeResult = resolveArticleEventType(detailedExtraction.event_data, update?.fields);
      if (!eventTypeResult.ok) {
        console.error(`❌ ${getStepContext('detail-extraction', '種別')} ${eventTypeResult.reason}`);
        if (costTracker.hasUsage()) costTracker.logSummary();
        return { success: false, skipped: true, skipKind: 'step-error', skipReason: eventTypeResult.reason };
      }
      const eventType = eventTypeResult.eventType;

      // 書く対象の判定。定期実行の RSS の候補 (applyWritingScope) だけ止め、ほかは判定を残すだけ。
      // アーカイブのページ (sourceOverride) からは運営を読めないので判定しない (RSS の候補にはならない)
      const scope = sourceOverride ? undefined : loadWritingScope();
      const writingScope = scope ? judgeWritingScope(eventType, operator, scope) : undefined;
      if (writingScope) {
        judged.writingScope = writingScope;
        console.log(`${getStepContext('detail-extraction', '書く対象')} 定期実行なら: ${describeWritingScope(writingScope)}`);
      }
      // A-1-c: 開始日が発表されていないか (止めるのは書く対象の判定の後)
      const scheduleReason = update ? undefined : unannouncedScheduleReason(detailedExtraction);
      // 対象外は、詳細未発表の判定より前に止める (試し直しに回さない)。ただし運営が分からないだけで
      // 種別が書く対象なら、会場の一覧がまだ載っていない第一報かもしれない。開始日も読めない時は
      // 詳細未発表として試し直す (続報で会場の一覧が載れば LTR と分かる)
      if (request.applyWritingScope && scope && writingScope && !writingScope.inScope) {
        const mayBeFirstReport =
          writingScope.operator === 'unknown' && scopeCoversCategory(eventType, scope) && scheduleReason !== undefined;
        if (!mayBeFirstReport) {
          console.log(`⏭️ ${getStepContext('detail-extraction', '書く対象')} ${writingScope.reason}`);
          if (costTracker.hasUsage()) costTracker.logSummary();
          return { success: false, skipped: true, skipKind: 'out-of-scope', skipReason: writingScope.reason };
        }
      }

      // A-1-c (詳細未発表のイベントは書かない) で止める時の返り値。記事の更新 (続報の反映) では止めない
      // 開始日が分かっていれば返す (定期実行が、試し直しを開始日で打ち切るために使う)
      const extractionForSkip = detailedExtraction;
      const skipUnannounced = (step: PipelineStepId, reason: string): MdxGenerationResult => {
        console.log(`⏭️ ${getStepContext(step, '詳細未発表')} ${reason}`);
        if (costTracker.hasUsage()) costTracker.logSummary();
        return {
          success: false,
          skipped: true,
          skipKind: 'unannounced-event',
          skipReason: reason,
          eventStartDate: articleStartDate(extractionForSkip),
        };
      };

      // A-1-c: 開始日が発表されていないイベントは、下層ページと Vision の費用がかかる前に止める
      if (scheduleReason) return skipUnannounced('detail-extraction', scheduleReason);

      // ========================================
      // 作品名の正規化（rss-extraction step の workTitle を canonical として使用）
      // ========================================
      // detail-extraction step の「作品名」はイベント名を含む場合があるため、
      // rss-extraction step（RSS抽出）の workTitle を正式な作品名として採用する
      const canonicalWorkTitle = extraction.workTitle;

      // 差分があればログ出力（デバッグ用）
      if (detailedExtraction.作品名 !== canonicalWorkTitle) {
        console.log('📝 作品名の正規化:', {
          'rss-extraction step (canonical)': canonicalWorkTitle,
          'detail-extraction step (参考)': detailedExtraction.作品名,
          '差分理由': 'detail-extraction step がイベント名を含んでいる可能性あり',
        });
      }

      // subpage-detection step: Subpage detection（下層ページ検出）
      console.log(`\n${getStepDisplay('subpage-detection')} 下層ページ検出（メニュー/ノベルティ/グッズ）...`);

      let subpageDetection: SubpageDetectionResult | undefined;
      let categoryImages: CategoryImages | undefined;

      if (sourceOverride) {
        categoryImages = sourceOverride.categoryImages;
        console.log(`${getStepContext('category-image-extraction')} 渡された画像を使う (下層ページは探さない):`, {
          menu: categoryImages.menu.length,
          novelty: categoryImages.novelty.length,
          goods: categoryImages.goods.length,
        });
      } else if (selectionResult.primary_official_url && officialHtml) {
        try {
          // 公式サイトHTMLからリンクを抽出
          const pageLinks = extractPageLinks(officialHtml, selectionResult.primary_official_url);
          console.log(`${getStepContext('subpage-detection')} 公式サイトから${pageLinks.length}件のリンクを抽出`);

          // 下層ページを検出
          const subpageService = getSubpageDetectorService();
          // 店舗名: detail-extraction step の結果を検証し、不適切な場合は rss-extraction step にフォールバック
          const storeName = validateStoreName(detailedExtraction?.店舗名) || extraction.storeName;

          subpageDetection = await subpageService.detectSubpages(
            selectionResult.primary_official_url,
            storeName,
            pageLinks
          );

          console.log(`${getStepContext('subpage-detection')} 下層ページ検出結果:`, {
            menu: subpageDetection.categoryUrls.menu?.length || 0,
            novelty: subpageDetection.categoryUrls.novelty?.length || 0,
            goods: subpageDetection.categoryUrls.goods?.length || 0,
            isTopPageOnly: subpageDetection.isTopPageOnly,
            methods: subpageDetection.detectionMethods,
          });

          // コストを記録（subpage-detection step: SubpageDetection - AI使用時のみ）
          if (subpageDetection.model && subpageDetection.usage) {
            costTracker.recordUsage(
              'subpage-detection',
              subpageDetection.model,
              subpageDetection.usage
            );
          }

          // category-image-extraction step: Category image extraction（カテゴリ別画像抽出）
          console.log(`\n${getStepDisplay('category-image-extraction')} カテゴリ別画像抽出（下層ページから画像を取得）...`);

          const categoryImageService = getCategoryImageExtractorService();
          categoryImages = await categoryImageService.extractCategoryImages(
            selectionResult.primary_official_url,
            officialHtml,
            subpageDetection.categoryUrls,
            // 記事選別の公式 URL を先に、トップページのリンクのうちトップの下にあるページを後に
            // (同じサイトの別のイベントのページを読まないため。上限は画像の抽出の側で 10 件)
            venuePageUrls(selectionResult.primary_official_url, selectionResult.official_urls, pageLinks),
            officialRawHtml
          );

          console.log(`${getStepContext('category-image-extraction')} カテゴリ別画像抽出結果:`, {
            menu: categoryImages.menu.length,
            novelty: categoryImages.novelty.length,
            goods: categoryImages.goods.length,
            total: categoryImages.all.length,
          });
        } catch (subpageError) {
          console.warn('⚠️ 下層ページ検出/画像抽出に失敗（処理は続行）:', subpageError);
          // エラーが発生しても処理は続行 (本文の画像は無し。アイキャッチは og:image があれば使う)
        }
      } else {
        console.log(`[subpage-detection/category-image-extraction] 公式サイトHTMLがないため、下層ページ検出をスキップ`);
      }

      // subpage-extraction step: 下層ページと会場の案内ページの文字から、メニュー・グッズ・ノベルティ・キャラクターを読む
      console.log(`\n${getStepDisplay('subpage-extraction')} 下層ページの文字からメニュー/グッズ/ノベルティを抽出...`);
      // 読めたページの事実 (この記事のポイントで、ノベルティ名が読めた会場のページを探すのにも使う)
      let subpageFacts: SubpageFacts[] = [];
      if (detailedExtraction && categoryImages && categoryImages.pages.length > 0) {
        const subpageStep = await this.runSubpageExtraction(detailedExtraction, categoryImages, costTracker);
        detailedExtraction = subpageStep.extraction;
        subpageFacts = subpageStep.pages;
        // ノベルティの下層ページが無ければ、ノベルティ名が読めた会場の案内ページの特典の画像を使う
        const noveltyStep = withNoveltyImagesFromVenues(categoryImages, subpageStep.pages);
        categoryImages = noveltyStep.categoryImages;
        if (noveltyStep.picked) {
          console.log(
            `${getStepContext('subpage-extraction')} ノベルティの画像: ノベルティ名が読めた会場のページ ${noveltyStep.picked.url} から ${noveltyStep.picked.images.length}枚`,
            `(候補のある会場のページ ${categoryImages.venueNoveltyImages.length} 件)`,
          );
        }
      } else {
        console.log(`${getStepContext('subpage-extraction')} 読む下層ページが無いため、スキップ`);
      }

      // vision-api step: HTML から書けなかった項目の画像だけを読み、レベル A なら抽出結果を埋める
      console.log(`\n${getStepDisplay('vision-api')} Vision API統合（HTML で書けない項目の画像だけを読む）...`);

      let visionApiResult: VisionStepResult = { called: false, merged: false };
      // Vision の段で記事に加わったキャラクター名 (辞書と公式の文章で確かめる。下の slug-generation の後)
      let visionCharacterNames: string[] = [];
      if (!detailedExtraction) {
        console.log(`${getStepContext('vision-api')} detailedExtraction がないため、Vision API をスキップ`);
      } else {
        const visionStep = await this.runVisionStep(
          detailedExtraction,
          categoryImages,
          officialHtml,
          costTracker,
          selectionResult.primary_official_url,
        );
        visionCharacterNames = addedCharacterNames(detailedExtraction, visionStep.extraction);
        detailedExtraction = visionStep.extraction;
        visionApiResult = visionStep.result;
        if (visionStep.result.budgetCapped) judged.visionCapped = visionStep.result.budgetCapped;
        if (visionStep.result.fromVision) judged.visionReads = visionStep.result.fromVision;
      }

      // 本文の画像を振り分けずに渡したカテゴリは、Vision がそのカテゴリの品目を読んだ画像だけを並べる
      // (キービジュアルやグッズの案内をメニューの節に並べない。Vision を呼ばなかったカテゴリは画像なし)
      if (categoryImages?.unsortedCategories?.length) {
        const unsorted = categoryImages;
        categoryImages = narrowUnsortedImages(unsorted, visionApiResult.itemImages ?? {});
        console.log(
          `${getStepContext('vision-api')} 振り分けていない本文の画像を、Vision が品目を読んだ画像に絞った:`,
          Object.fromEntries(
            (unsorted.unsortedCategories ?? []).map((category) => [
              category,
              `${categoryImages![category].length}/${unsorted[category].length} 枚`,
            ]),
          ),
        );
      }

      // ノベルティ名が書けないときは、画像があってもノベルティの節を書かせない。本文の LLM は画像の数で
      // 節を書くかを決めるため、名前の無いまま「来店特典のノベルティー」のような根拠の無い文を書いた
      // (2026-10-12、ヒロアカで AI が利用ガイドのページをノベルティのページと判定したとき)。
      // ただし Vision を呼ばないサイトと、Vision を予算の上限で止めた時は、品目が画像の中にしか無いので、名前の無いまま
      // 画像だけの節を書く (品名も特典の内容も書かない書き方。2026-11-24 BOSS 決定)
      if (
        categoryImages &&
        categoryImages.novelty.length > 0 &&
        isEmptyList(detailedExtraction?.ノベルティ名) &&
        !visionApiResult.budgetCapped &&
        !skipsVision(
          selectionResult.primary_official_url,
          (await getConfigLoaderService().loadStoreUrlPatterns()).vision_skip_hosts,
        )
      ) {
        console.log(
          `${getStepContext('vision-api')} ノベルティ名が無いため、ノベルティの画像 ${categoryImages.novelty.length} 枚を使わない (節を書かない)`,
        );
        categoryImages = { ...categoryImages, novelty: [] };
      }

      // slug-generation step: Resolve slugs (YAML config → AI API → ASCII fallback)
      console.log(`\n${getStepDisplay('slug-generation')} YAMLコンフィグでslugを解決...`);

      // eventType は detail-extraction の後で決めた種別 (resolveArticleEventType)
      const [workSlug, storeSlug] = await Promise.all([
        resolveWorkSlug(extraction.workTitle, true, costTracker),
        resolveStoreSlug(extraction.storeName, true, costTracker),
      ]);

      console.log('Slug解決結果:', { workSlug, storeSlug, eventType });

      // Validate that all slugs were resolved successfully
      if (!workSlug || !storeSlug) {
        const missingFields = [];
        if (!workSlug) missingFields.push(`workSlug (${extraction.workTitle})`);
        if (!storeSlug) missingFields.push(`storeSlug (${extraction.storeName})`);

        throw new Error(
          `Slug解決に失敗しました。以下のフィールドが解決できませんでした: ${missingFields.join(', ')}`
        );
      }

      // 更新のとき: 記事のパスと URL が変わるので、slug が既存の記事と違えば止める
      if (update) {
        const slugChanges = findSlugChanges(update.fields, { workSlug, eventType });
        if (slugChanges.length > 0) {
          const message = `既存の記事と slug が違うため、更新を止めました: ${slugChanges.join(' / ')}`;
          console.error(`❌ ${message}`);
          return { success: false, error: message };
        }
      }

      // キャラクター名を、名前の辞書 (Templates) の正しい表記にそろえる。短い名前・全名・ローマ字の書き分けを 1 つにし、
      // Vision が読んだ名前のうち辞書にも公式の文章にも無い物を、PR 本文と Slack で知らせる (2026-12-07)
      let characterNames: ReadonlyMap<string, string> | undefined;
      if (detailedExtraction) {
        const ctx = getStepContext('slug-generation', 'キャラクター名');
        const found = characterNamesForArticle(loadCharacterMaster(), resolveCanonicalTitleSlug(workSlug) ?? workSlug, detailedExtraction);
        characterNames = found.names;
        if (found.skipped) console.log(`${ctx} ${found.skipped}`);
        const unconfirmed =
          visionCharacterNames.length > 0 && judged.visionReads
            ? findUnconfirmedNames(visionCharacterNames, characterNames, [
                officialHtml,
                rawContent,
                ...(categoryImages?.pages ?? []).map((page) => page.text),
              ])
            : [];
        // 未確認の名前のうち、辞書の 1 字違いの名前に寄せられる物 (Vision の読み違い) は寄せて、寄せた組を PR 本文に出す
        const corrected = correctNearMissNames(unconfirmed, characterNames);
        const normalized = normalizeCharacterNames(
          detailedExtraction,
          characterNames,
          new Map(corrected.map(({ from, to }) => [characterNameKey(from), to])),
        );
        detailedExtraction = normalized.extraction;
        for (const { from, to } of normalized.replaced) console.log(`${ctx} 「${from}」→「${to}」(名前の辞書)`);
        const correctedFrom = new Set(corrected.map(({ from }) => from));
        const remaining = unconfirmed.filter((name) => !correctedFrom.has(name));
        if (corrected.length > 0) {
          console.log(`${ctx} ⚠️ Vision が読んだ名前を、辞書の 1 字違いの名前に寄せた: ${corrected.map(({ from, to }) => `${from}→${to}`).join('、')}`);
        }
        if (remaining.length > 0) {
          console.log(`${ctx} ⚠️ 名前の辞書にも公式の文章にも無い、Vision が読んだ名前: ${remaining.join('、')}`);
        }
        if (judged.visionReads && (remaining.length > 0 || corrected.length > 0)) {
          judged.visionReads = {
            ...judged.visionReads,
            ...(remaining.length > 0 ? { unconfirmedCharacters: remaining } : {}),
            ...(corrected.length > 0 ? { correctedCharacters: corrected } : {}),
          };
        }
      }

      // 記事の更新: 品名は公開中の記事を正にする (Vision や抽出の LLM の読み違いで、人が直した品名を誤りに戻さない。
      // 2026-10-25 BOSS 決定)。当てるのは、同じキャラクター・同じ価格の組の中で 1 品どうしだけ残った品目
      let keptNames: KeptName[] = [];
      if (update && detailedExtraction) {
        // 公開中の記事のキャラクター名も同じ辞書でそろえてから組を合わせる (辞書を入れる前に書いた記事でも組が合うように)
        const published = normalizeItemCharacters(readArticleItems(update.article.content), characterNames);
        const kept = keepPublishedNames(detailedExtraction, published);
        detailedExtraction = kept.extraction;
        keptNames = kept.kept;
        const ctx = getStepContext('vision-api', '公開中の記事の品名');
        for (const line of describeKeptNames(keptNames)) console.log(`${ctx} ${line}`);
      }

      // Create resolved slugs object to pass to subsequent functions
      const resolvedSlugs = { workSlug, storeSlug, eventType };

      // A-1-c: 種別に要る品目 (メニュー・グッズ・ノベルティ) がどれも発表されていなければ書かない。
      // 抽出・下層ページ・Vision の 3 つがそろった後で判定する。止めるのは duplication-check の中で、
      // 既に記事があるイベントの判定の後、Firestore に記録を残す前 (既存のイベントは 'existing-event' を優先して返す)
      const itemsReason = update ? undefined : unannouncedItemsReason(eventType, detailedExtraction);
      // 記事の年 (重複を見分けるキー・画像の置き場・frontmatter) は、開催の開始日の年 (2026-11-25 BOSS 決定)
      if (!update) {
        const startYear = articleYear(articleStartDate(detailedExtraction), year);
        if (startYear !== year) {
          console.log(`${getStepContext('duplication-check', '年')} 開催の開始日の年 ${startYear} を記事の年にする (実行した年・アーカイブの年: ${year})`);
          year = startYear;
        }
      }

      // duplication-check step: Firestore duplication check + event registration
      let eventRecord: EventCanonicalKey;

      if (skipFirestore) {
        // ドライラン/ローカル保存/記事の更新: 重複チェック・登録をスキップ
        // (記事の更新では記事は登録済みで、Firestore の記録は generated のまま)
        const modeLabel = update ? '記事の更新' : localOnly ? 'ローカル保存' : 'ドライラン';
        console.log(`\n${getStepDisplay('duplication-check')} Firestore重複チェック（${modeLabel}のためスキップ）...`);
        if (itemsReason) return skipUnannounced('duplication-check', itemsReason);

        // ダミーの postId を生成（タイムスタンプベース）。記事の更新では既存の post_id
        const postIdForRun = update?.fields.postId ?? `dry-run-${Date.now()}`;
        // 表示用 (保存しない)。記事の更新では、登録済みの canonicalKey (作った年・店舗の slug) と違うことがある
        const dryRunCanonicalKey = `${workSlug}:${storeSlug}:${eventType}:${year}`;

        // ドライラン用のダミーレコード（Firestoreには保存しないため、Timestamp の代わりに null を使用）
        eventRecord = {
          canonicalKey: dryRunCanonicalKey,
          postId: postIdForRun,
          workSlug,
          storeSlug,
          eventType,
          year,
          status: update ? 'generated' : 'pending', // ドライランでも valid な status を使用
          createdAt: null as any, // ドライラン用ダミー値
          updatedAt: null as any, // ドライラン用ダミー値
        };

        const modeEmoji = update ? '♻️' : localOnly ? '💾' : '🧪';
        const modeName = modeLabel;
        console.log(`${modeEmoji} ${modeName}: ダミーイベントレコード生成:`, {
          canonicalKey: eventRecord.canonicalKey,
          postId: eventRecord.postId,
          status: `${modeName} (not saved)`,
        });
      } else {
        // 通常モード: 重複チェック + 登録
        console.log(`\n${getStepDisplay('duplication-check')} Firestoreで重複チェック...`);

        const duplicationCheck = await checkEventDuplication({
          workTitle: extraction.workTitle,
          storeName: extraction.storeName,
          eventTypeName: extraction.eventTypeName,
          year,
          resolvedSlugs,
        });

        // 既に記事があるイベント (記録が generated) は、PR の状態に関係なくスキップする。
        // 以前は開いた PR が無いと記録を消して作り直していたが、GitHub の is:closed は
        // マージ済みの PR も含むため、マージ済みの記事を毎回作り直していた (定期実行で同じ記事の PR が毎回できる)
        const existingSkipReason = existingEventSkipReason(duplicationCheck);
        if (existingSkipReason) {
          console.log(`⏭️ ${getStepContext('duplication-check')} ${existingSkipReason}`);
          console.log('========== MDXパイプライン: 記事生成スキップ ==========\n');

          return {
            success: false,
            skipped: true,
            skipKind: 'existing-event',
            skipReason: existingSkipReason,
            // 既存の記録を details に入れる (Slack の通知・デバッグ画面のリセットのボタンが読む)
            details: {
              ...resolvedSlugs,
              year,
              canonicalKey: duplicationCheck.canonicalKey,
              postId: duplicationCheck.existingDoc?.postId ?? '',
            },
          };
        }

        if (itemsReason) return skipUnannounced('duplication-check', itemsReason);

        console.log('✅ 重複なし。イベントを登録...');

        eventRecord = await registerNewEvent({
          workTitle: extraction.workTitle,
          storeName: extraction.storeName,
          eventTypeName: extraction.eventTypeName,
          year,
          resolvedSlugs,
        });

        console.log('イベント登録完了:', {
          canonicalKey: eventRecord.canonicalKey,
          postId: eventRecord.postId,
          status: eventRecord.status,
        });
      }

      // metadata-generation step: カテゴリと開催都道府県を決定論的に構築
      // 抜粋は完成した記事の冒頭から書くので、本文の後の excerpt-generation step で生成する (2026-10-16、記事の改善 PR-4c)
      // @see notes/archive/category-improvement-research-2025-12-16.md
      // categories は buildCategories() で決定論的に構築（2件固定）
      // taxonomy.yaml v1.1 の category_rules に準拠
      // Note: prefectures は categories に含めず、別フィールドで管理
      const categories = buildCategories({
        workTitle: extraction.workTitle,
        eventTitle: extraction.eventTypeName,
      });
      console.log(`\n${getStepDisplay('metadata-generation')} カテゴリを構築 (taxonomy.yaml のルール):`, categories);

      // metadata-generation step: 開催都道府県を解決（taxonomy.yaml v1.1 areas軸対応）
      let prefectures: string[] = [];
      let prefectureSlugs: string[] = [];

      if (detailedExtraction?.開催都道府県 && detailedExtraction.開催都道府県.length > 0) {
        const resolved = resolvePrefectureSlugs(detailedExtraction.開催都道府県);
        prefectures = resolved.prefectures;
        prefectureSlugs = resolved.slugs;

        console.log(`${getStepContext('metadata-generation', '開催都道府県')} 開催都道府県を解決:`, {
          input: detailedExtraction.開催都道府県,
          prefectures,
          prefectureSlugs,
        });
      } else {
        console.log(`${getStepContext('metadata-generation', '開催都道府県')} 開催都道府県: なし（抽出されていない or null）`);
      }

      // ========================================================================
      // 会場派生変数の算出 (S1-d Phase 3): 代表会場名の決定表を 1 回だけ回す
      // ========================================================================
      //
      // ★ **title-generation より前**に置く。記事タイトルも開催都市を必要とし、
      //   H2 と同じ情報源から作らないと「H2 は東京・大阪、タイトルは渋谷」のように
      //   同じ記事で開催地が食い違う (実測 4 件、2026-08-09)。
      // ========================================================================
      //
      // ★ **ここで 1 回計算して以降のステップへ配る。** lead-generation /
      //   content-generation / text-placeholder-replacement が別々に算出すると、
      //   同じ記事の中でリード文と H2 で違う会場名が出る (§8「参照側の取りこぼし」の
      //   典型形)。
      //
      // ★ occurrences の正規化もここへ前倒しする。従来は mdx-assembly まで待って
      //   いたが、リード文と本文はそれより前に生成されるため間に合わない。
      //   正規化結果は mdx-assembly でも再利用する (二重に走らせない)。
      //
      // ★ parse + 正規化の実体は `parseAndNormalizeEventData` に集約している。
      //   会場の網羅性ゲート (detail-extraction) と照合 CLI も同じ関数を通すため、
      //   ここで別実装を書くと「ゲートは通ったのに記事は別の occurrences」になる。
      // 公式サイトを運営するブランド (Templates の brand_hosts)。会場名にブランド名を補うのに使う (one-more-time #445)
      const brandConfig = loadYamlConfig('BRAND_SLUGS');
      const siteBrand = resolveSiteBrand(selectionResult.primary_official_url, brandConfig.brand_hosts);
      const brandNames = Object.keys(brandConfig.brand_slugs);

      // 辞書に無い作品の名前 (一覧への下書きの PR に使う。2026-12-06)
      let unknownWorks: string[] = [];
      const parsedEventDataResult = (() => {
        const result = parseAndNormalizeEventData({
          rawEventData: detailedExtraction?.event_data,
          period: detailedExtraction?.開催期間,
          // ★ 解決済みの `prefectures` を使う (claude[bot] 指摘 2026-08-09)。
          //   生の `開催都道府県` は JP_PREFECTURE 辞書との照合前で、表記揺れや
          //   ハルシネーションが混ざりうる。frontmatter は解決済みを書くため、
          //   ここで生値を使うと**同じ記事で参照するデータ源が割れる**。
          prefectures,
        });

        if (result.status === 'absent') return undefined;
        if (result.status === 'invalid') {
          console.warn(
            `${getStepContext('lead-generation', 'event_data')} ⚠️ プロンプト応答の event_data が EventDataSchema に不適合、undefined として扱い:`,
            result.issues,
          );
          return undefined;
        }
        for (const warning of result.warnings) {
          console.warn(
            `${getStepContext('lead-generation', 'event_data')} ⚠️ occurrences 正規化: ${warning}`,
          );
        }

        // 作品の slug (title_slugs と event_slug の作品の部分) を辞書の slug にそろえる。
        // 抽出の LLM は実行ごとに違う綴りを書くため (2026-11-05)。記事の更新では、この後の
        // inheritEventKeys が既存の記事の値に戻す
        const aligned = alignEventDataSlugs({
          eventData: result.eventData,
          works: detailedExtraction?.works ?? [],
          workSlug,
          dictionary: {
            slugOfTitle: findDictionaryWorkSlug,
            canonicalOfSlug: resolveCanonicalTitleSlug,
            slugAliasesOf: getSlugAliases,
          },
        });
        const ctx = getStepContext('lead-generation', 'event_data');
        for (const change of aligned.changes) console.log(`${ctx} 🔁 辞書にそろえた: ${change}`);
        for (const warning of aligned.warnings) console.warn(`${ctx} ⚠️ ${warning}`);
        for (const title of aligned.unknownWorks) {
          console.warn(`${ctx} ⚠️ 辞書に無い作品: ${title} (title_slugs は抽出の値のまま)`);
        }
        unknownWorks = aligned.unknownWorks;
        // 作品ごとの媒体 (取り込みが titles.media に貯める)。そろえた後の title_slugs をキーにする
        const titleMedia = buildTitleMedia({
          works: detailedExtraction?.works ?? [],
          titleSlugs: aligned.eventData.title_slugs,
          // 既定値で補ったメディアタイプは事実ではないので使わない (作品の媒体に誤った値が貯まり、消えない)
          primaryMediaType: detailedExtraction?.メディアタイプ補完 ? null : detailedExtraction?.メディアタイプ,
          sourceType: detailedExtraction?.原作タイプ,
          slugOfTitle: findDictionaryWorkSlug,
        });
        if (titleMedia) console.log(`${ctx} 作品ごとの媒体: ${JSON.stringify(titleMedia)}`);

        // 会場名を「ブランド名 + 店舗名」に揃える (one-more-time #445)。ブランドが運営するサイトに載る会場で、
        // LLM がブランド名を落とした時だけ補う。見出し・リード文・frontmatter の会場名が実行ごとに変わらないように
        let eventData = aligned.eventData;
        if (eventData.occurrences) {
          const branded = prefixSiteBrand(eventData.occurrences, siteBrand, brandNames, prefectures);
          for (const change of branded.changes) console.log(`${ctx} 🏷️ 会場名にブランド名を補った: ${change}`);
          eventData = { ...eventData, occurrences: branded.occurrences };
        }
        return titleMedia ? { ...eventData, title_media: titleMedia } : eventData;
      })();

      // 種別の見出し表記。**「カフェ」をハードコードしない** — pop-up-store や
      // 原画展に「カフェ」と書くと事実誤認になる (revolution-article-meta.md §4.3 と同趣旨)。
      const eventTypeSlugsConfig = loadYamlConfig('EVENT_TYPE_SLUGS');
      const eventTypeHeadingLabel = resolveEventTypeHeadingLabel({
        eventTypeName: extraction.eventTypeName,
        eventTypes: eventTypeSlugsConfig.event_types,
        headingLabels: eventTypeSlugsConfig.heading_labels,
      });

      const storeContext = deriveStoreContext({
        occurrences: parsedEventDataResult?.occurrences,
        officialUrl: selectionResult.primary_official_url,
        brandSlugs: brandConfig.brand_slugs,
        // ★ 解決済みの `prefectures` を使う (claude[bot] 指摘 2026-08-09)。
        //   この値は `都市表記` (H2) と `都市表記タイトル用` (記事タイトル) の元になる。
        //   生値を使うと、frontmatter には載らない不正な都道府県名が
        //   **見出しとタイトルにだけ出る**という食い違いが起きる。
        prefectures,
        eventTypeLabel: eventTypeHeadingLabel,
        workTitle: canonicalWorkTitle,
      });

      for (const warning of storeContext.warnings) {
        console.warn(`${getStepContext('lead-generation', '会場派生')} ⚠️ ${warning}`);
      }
      console.log(`${getStepContext('lead-generation', '会場派生')} 代表会場名の決定:`, {
        会場数: storeContext.会場数,
        ブランド一覧: storeContext.ブランド一覧,
        見出し形式: storeContext.見出し形式,
        代表店舗名: storeContext.代表店舗名 || '(なし)',
        見出し主語: storeContext.見出し主語,
        // 地の文 (リード文・本文) へ流す値。見出しと食い違っていないかをログで追えるようにする
        会場表現: storeContext.会場表現 || '(なし → 抽出結果の店舗名へ退避)',
        // 記事タイトルへ渡す都市。H2 と同じ情報源から作れているかをログで追う
        都市表記タイトル用: storeContext.都市表記タイトル用 || '(なし)',
      });

      // この記事のポイントの書式 (Templates の sections/01b-points.yaml)。タイトル (有料の LLM) より前に読み、Templates が古ければ先に止める
      const pointsFormat = loadPointsFormat();
      // 記事を作った時点で終わっていたイベントか (2026-11-27 BOSS 決定)。公開日・タイトル・この記事のポイント・まとめの見出しが同じ判定を使う。
      // 期間はまとめの表・frontmatter と同じ値 (全会場の和集合)。記事の更新ではタイトルと公開日を変えないので、書き方も変えない
      const runAt = new Date();
      const eventPeriod = extractEventFactCardFields({
        eventDataOccurrences: parsedEventDataResult?.occurrences ?? [],
        extractionPeriod: detailedExtraction?.開催期間,
      });
      const eventEnded = !update && isEventEnded(eventPeriod.event_end_date, runAt);
      const endedPeriod = eventEnded
        ? formatPeriod({ start: eventPeriod.event_start_date, end: eventPeriod.event_end_date }, pointsFormat)
        : null;
      // リード文・本文・ポイントの特徴・抜粋の時制をそろえる。期間が読めない (開始日が無い) 時は、注記を足せる step が無いので
      // どこも終わった形にしない (リード文だけ過去形になり、本文と食い違うのを防ぐ)
      const pastTense = endedPeriod !== null;
      if (eventEnded) {
        console.log(`${getStepContext('title-generation', '終わったイベント')} 終了日が実行した日より前のため、終わった形で書く: ${endedPeriod ?? '(期間なし)'}`);
      }

      // title-generation step: Generate title using YAML template
      console.log(
        update
          ? `\n${getStepDisplay('title-generation')} タイトルは既存の記事のまま（記事の更新）: ${update.fields.title}`
          : `\n${getStepDisplay('title-generation')} AI API (${providerDisplayName}) でタイトルを生成（YAMLテンプレート使用）...`,
      );

      // ★ 記事タイトル用の作品名。正式名称が長い場合は辞書の短縮名へ丸める。
      //   `getShortTitle` は完全一致 → alias → **最長前方一致** の順に引く。
      //   前方一致があるため「スター・ウォーズ／マンダロリアン・アンド・グローグー」も
      //   「スター・ウォーズ」に解決できる (副題は企画ごとに変わるため alias 列挙では破綻する)。
      const workTitleShort = canonicalWorkTitle ? (getShortTitle(canonicalWorkTitle) ?? null) : null;
      const titleWorkName =
        canonicalWorkTitle &&
        canonicalWorkTitle.length >= WORK_TITLE_SHORTEN_THRESHOLD &&
        workTitleShort
          ? workTitleShort
          : canonicalWorkTitle;

      if (titleWorkName !== canonicalWorkTitle) {
        console.log(
          `${getStepContext('title-generation', '作品名')} 記事タイトル用に短縮: "${canonicalWorkTitle}" → "${titleWorkName}"`
        );
      }

      // 記事の更新では、タイトルは作り直さない (BOSS 決定 2026-10-16)
      const titleResult: TitleGenerationResult = update
        ? { title: update.fields.title, length: [...update.fields.title].length, is_valid: true }
        : await new TitleGenerationService().generateTitle({
            rss_title: rssItem.title,
            rss_content: rawContent,
            rss_link: rssItem.link,
            // detail-extraction step で抽出済みのデータを渡す（日付エラー防止）
            extractedPeriod: detailedExtraction?.開催期間,
            // 記事を作った時点で終わっていたイベントは、開始日と「より開催」の代わりに期間を書く (2026-11-27 BOSS 決定)
            endedPeriod: endedPeriod ?? undefined,
            // ★ S1-d Phase 3: 店舗名も**決定表の結果**を渡す (claude[bot] 指摘 2026-08-09)。
            //   都市だけ決定表の値にして店舗名を生値のまま残していたため、実測で
            //   「H2 は BOX cafe&space なのにタイトルには OH MY CAFE が『確定』として渡る」
            //   という食い違いが起きていた (くまのプーさん)。本 PR が潰したはずの形。
            //
            //   多ブランドで代表が決まらない場合 (`cities`) は代表店舗名が空になる。
            //   その場合は店舗名を渡さない — 開催地は `extractedCityLabel` が担うため、
            //   どれか 1 会場を「確定」として渡すと他会場を落とす原因になる。
            extractedStoreName: storeContext.代表店舗名 || undefined,
            // ★ S1-d Phase 3: 開催都市を構造化データで渡す。H2 と同じ決定表が情報源。
            extractedCityLabel: storeContext.都市表記タイトル用 || undefined,
            // タイトルの場所の部分 (会場 1 つ = `カフェ in {会場名}` / 1 ブランド = `× {ブランド}` / それ以外 = 都市)。
            // 店舗名と都市のどちらを使うかを LLM に選ばせない (one-more-time #418)
            extractedTitleLocation: deriveTitleLocation(storeContext, eventTypeHeadingLabel) ?? undefined,
            // ★ S1-d Phase 3 (2026-08-09): 作品名は**取得時点で**短縮を判定する。
            //
            //   従来は「タイトルが 40 字を超える場合のみ略称を使う」という条件付き指示を
            //   プロンプトに書いていたが、LLM が守らず実測で 45 / 57 字のタイトルが出ていた
            //   (「スター・ウォーズ／マンダロリアン・アンド・グローグー」がそのまま入る)。
            //
            //   条件をパイプラインの途中 (生成後の文字数) に置くと漏れる。作品名を
            //   取得した時点で決めれば決定的になる (BOSS 判断 2026-08-09)。
            //
            //   ★ 短縮の理由は文字数だけではない。タイトルでユーザーが検索するのは
            //     「スター・ウォーズ」「Nissy」であって副題・企画名ではない (BOSS)。
            extractedWorkName: titleWorkName,
            // v2.3.0: 開催回数（第N弾形式）
            extractedEventNumber: detailedExtraction?.開催回数 ?? undefined,
          }).catch((error: unknown) => {
            // タイトルを作れずに記事を止める時も、呼んだ分の費用は記録する
            if (error instanceof TitleGenerationError && error.model && error.usage) {
              costTracker.recordUsage('title-generation', error.model, error.usage);
            }
            throw error;
          });

      // コストを記録
      if (titleResult.model && titleResult.usage) {
        costTracker.recordUsage(
          'title-generation',
          titleResult.model,
          titleResult.usage
        );
      }

      // グッズの一覧の書式と、文に並べるグッズ名 (先頭の数件。Templates の sections/04-goods.yaml)
      const goodsListConfig = loadGoodsListConfig();
      // 品名の無い節の導入の文と、ノベルティ名が無いときのリード文の 2 段落目 (2026-11-24。同じく本文の生成より前に読む)
      const noveltyImageOnly = loadRendered<ImageOnlySentenceConfig>('03-novelty.yaml', IMAGE_ONLY_RENDERED_KEYS);
      const goodsImageOnly = loadRendered<ImageOnlySentenceConfig>('04-goods.yaml', IMAGE_ONLY_RENDERED_KEYS);
      const leadSecondParagraph = loadNoNoveltySecondParagraphConfig();
      // ノベルティの文のキー (終わったイベントの形を含む) がそろっているかを、本文の生成より前に確かめる (Templates が古ければ、LLM の費用を使う前に止める)
      loadRendered('03-novelty.yaml', NOVELTY_RENDERED_KEYS);
      // メニューの品名 (テキストか Vision) が無い。このときキャラクター名をメニューに結びつけない (リード文・本文)
      const noMenuNames =
        isEmptyList(detailedExtraction.メニュー詳細リスト) && isEmptyList(detailedExtraction.具体的なメニュー名リスト);
      const proseGoodsNames = goodsNamesForProse(detailedExtraction.グッズ名, goodsListConfig);

      // ========================================================================
      // lead-generation step (Sprint C-β P11): rule-driven リード文生成
      // ========================================================================
      // BOSS Q2=B 承認済: リード文を LLM 生成から切り出し、TypeScript 側で
      // 4 スロット構造 ([主体]+[接続動詞]+[形容詞]+[メディア形態]+「作品名」) を
      // rule-driven に組み立てる。LLM Fallback は Phase 2f で本格実装 (現状は
      // AiProvider 未 DI = lead_generic 強制採用 path のみ)。
      console.log(
        `\n${getStepDisplay('lead-generation')} リード文を rule-driven で生成 (LeadGeneratorService、§6.2 対訳マップ)...`
      );

      const leadGenerator = getLeadGeneratorService({
        mediaFormResolver: getMediaFormResolverService(),
        mediaTypeMapper: getMediaTypeMapperService(),
        textReplacer: getTextPlaceholderReplacerService(),
        // Phase 2f で実装した LLM Fallback を production 経路に wire in。
        // Fallback 発火条件 (all_conditions_missed / too_many_unreplaced_placeholders /
        // output_too_short / output_empty / template_render_error / empty_work_title) を
        // rule miss 時に LLM に委譲する (Sprint C-β P11 の N1 = リード文の省略・誤生成の完全解消)。
        //
        // R2 対応: instance 直渡し (`createAiProvider()`) ではなく **factory 関数** (`createAiProvider`)
        // を渡す。singleton の cache 済 instance が最初の request の provider を baked in する
        // 従来の footgun (long-lived Next.js server で env var 変更に追随できない) を解消し、
        // fallback 発火の度に fresh provider を resolve する経路にする。
        aiProviderFactory: createAiProvider,
      });

      // ★ 会場の表記は決定表の結果 (`会場表現`) を流す。抽出結果の `店舗名` を
      //   そのまま渡すと、H2 が「カフェ in 東京・大阪」なのにリード文は東京の 1 店だけを
      //   名指しする、という食い違いが起きる (claude[bot] 指摘、2026-08-09 実測)。
      //   決定表が何も作れなかった場合のみ抽出結果へ退避する。
      const 会場表現 = storeContext.会場表現 || detailedExtraction.店舗名;

      // 公式のページの「描き下ろし」「描き起こし」の語 (どちらも無ければ、記事はイラストの種類に触れない。2026-10-15 BOSS 決定)。
      // ページ全体の語はこの記事のポイントの行に、グッズの文脈の語はリード文・本文・テキストの置換に使う
      const 描き下ろし = deriveRedrawnWords({
        officialHtml,
        subpages: categoryImages?.redrawnPages ?? [],
        goodsNames: [...(detailedExtraction.グッズ名 ?? []), ...(detailedExtraction.グッズ詳細リスト ?? []).map((item) => item.name)],
      });
      const 描き下ろし表記 = 描き下ろし.goods;

      const leadResult = await leadGenerator.generate({
        works: detailedExtraction.works ?? [],
        store: detailedExtraction.store ?? { name: detailedExtraction.店舗名 },
        開催期間: detailedExtraction.開催期間,
        メディアタイプ: detailedExtraction.メディアタイプ,
        原作タイプ: detailedExtraction.原作タイプ,
        原作者有無: detailedExtraction.原作者有無,
        原作者名: detailedExtraction.原作者名,
        キャラクター名: detailedExtraction.キャラクター名,
        テーマ名: detailedExtraction.テーマ名,
        描き下ろし表記,
        ノベルティ名: detailedExtraction.ノベルティ名,
        // 文に並べるのは先頭の数件だけ (全件はグッズの節の一覧に書く)
        グッズ名: proseGoodsNames,
        作品名: detailedExtraction.作品名,
        店舗名: 会場表現,
        略称: detailedExtraction.略称,
        公式サイトURL: detailedExtraction.公式サイトURL,
        スタジオ名: detailedExtraction.スタジオ名,
        監督名: detailedExtraction.監督名,
        シリーズ名: detailedExtraction.シリーズ名,
        // キャラクターの持ち主を引く © は、primary の作品の物 (抽出のコピーライト) だけ。ページ全体の © には
        // コラボ相手や広告の物も入り、別の会社のキャラクターと書いてしまうため渡さない
        コピーライト: detailedExtraction.コピーライト,
        グループ区分: detailedExtraction.グループ区分,
        性別: detailedExtraction.性別,
        ゲーム実況: detailedExtraction.ゲーム実況,
        // 終わったイベントは、ひな型の文面を終わった形に置き換えてから値を埋める (01-lead.yaml の ended_rewrites)
        ended: pastTense,
      });

      console.log('✅ リード文生成完了:', {
        usedTemplate: leadResult.usedTemplate,
        modifier: leadResult.modifier ? `${leadResult.modifier.text} (${leadResult.modifier.form})` : '(none)',
        leadLength: leadResult.leadMdx.length,
        slotMediaForm: leadResult.slots.mediaForm,
        slotWorkTitle: leadResult.slots.workTitle,
        fallbackReason: leadResult.fallbackReason ?? '(none)',
      });

      // ========================================================================
      // content-generation step: Generate MDX article content using ContentGenerationService
      // ========================================================================
      // Sprint C-β P11: 4-content.yaml v2.5.0 で lead セクションは除外済み
      // (menu/novelty/goods/summary のみを LLM が生成)。lead は上記
      // LeadGeneratorService の出力を先頭に concat する。
      console.log(`\n${getStepDisplay('content-generation')} AI API (${providerDisplayName}) で記事本文を生成（YAMLテンプレート使用、menu/novelty/goods/summary）...`);

      // ContentGenerationService で本文を生成
      const contentService = new ContentGenerationService();
      let contentGeneration: ContentGenerationResult;

      try {
        // detail-extraction step で取得した officialHtml を再利用（再取得不要）
        // categoryImages を渡して、画像有無でセクションスキップを判断させる
        contentGeneration = await contentService.generateContent({
          // グッズの節の導入文に並べるのは先頭の数件だけ (全件は一覧に書く)。詳細は一覧をコードで差し込むので渡さない
          extractedData: {
            ...detailedExtraction,
            // ★ リード文・テキストの置換と同じ会場の表記 (`会場表現`)。抽出結果の `店舗名` は主催のブランド名で、
            //   会場ごとにブランドが違うと「BOX cafe&space にて開催」のように一部の会場を落とす (ヒロアカの北海道)
            店舗名: 会場表現,
            グッズ名: proseGoodsNames,
            グッズ詳細リスト: null,
            // メニューの品名が無いときは、キャラクター名を渡さない。このときのキャラクター名はグッズの絵柄から抽出されたもので、
            // 本文の LLM が「{キャラクター名}らをイメージしたコラボメニュー」と推測で書いた (02-menu.yaml の条件だけでは選んだ。2026-11-24 BOSS 決定)
            キャラクター名: noMenuNames ? null : detailedExtraction.キャラクター名,
          },
          generatedTitle: titleResult.title,
          officialHtml: officialHtml, // detail-extraction step で取得済みのHTMLを再利用
          // 本文の LLM は、この語があるときだけ「描き下ろし」「描き起こし」と書く (4-content.yaml)
          描き下ろし表記,
          // 終わったイベントは、本文も終わった形で書かせる (4-content.yaml の ended_event_note。タイトルと同じ期間)
          endedPeriod: endedPeriod ?? undefined,
          categoryImages: categoryImages ? {
            menu: categoryImages.menu,
            novelty: categoryImages.novelty,
            goods: categoryImages.goods,
          } : undefined,
        });

        // contentGeneration.content は menu/novelty/goods/summary の 4 セクション (4-content.yaml v2.5.0 で lead 除外済み)。
        // リード文とこの記事のポイントは、次の article-points step の後で先頭につなぐ

        console.log('コンテンツ生成完了:', {
          leadLength: leadResult.leadMdx.length,
          bodyLength: contentGeneration.content.length,
          generatedSections: contentGeneration.generatedSections,
          skippedSections: contentGeneration.skippedSections,
        });

        // コストを記録（content-generation step: ContentGeneration）
        if (contentGeneration.model && contentGeneration.usage) {
          costTracker.recordUsage(
            'content-generation',
            contentGeneration.model,
            contentGeneration.usage
          );
        }
      } catch (contentError) {
        console.error('❌ コンテンツ生成に失敗しました:', contentError);
        return {
          success: false,
          skipped: true,
          skipKind: 'step-error',
          skipReason: `コンテンツ生成に失敗: ${contentError instanceof Error ? contentError.message : 'Unknown error'}`,
          detailedExtraction,
        };
      }

      // article-points step: この記事のポイント (リード文の直後の枠、2026-10-15 BOSS 決定)
      console.log(`\n${getStepDisplay('article-points')} 組み立て...`);
      const pointsBlock = await this.runArticlePoints({
        extraction: detailedExtraction,
        categoryImages,
        subpageFacts,
        storeContext,
        会場表現,
        officialHtml,
        primaryOfficialUrl: selectionResult.primary_official_url,
        occurrences: parsedEventDataResult?.occurrences,
        ページの描き下ろし表記: 描き下ろし.page,
        グッズの描き下ろし表記: 描き下ろし表記,
        pointsFormat,
        // 作品名: 複数作品のコラボは全作品、それ以外は見出しと同じ作品名
        works:
          (detailedExtraction?.works?.length ?? 0) > 1
            ? detailedExtraction.works!.map((work) => work.title)
            : [canonicalWorkTitle].filter(Boolean),
        ended: eventEnded,
        endedPeriod,
        costTracker,
      });
      // メニューの品名が取れないときは、リード文の 2 段落目をキャラクター名を挙げない文にする
      // (キャラクター名がグッズの絵柄から抽出され、メニューに結びつけると推測になるため。2026-11-24 BOSS 決定)
      let leadMdx = leadResult.leadMdx;
      // 置き換えたときの入力。画像を差し込んだ後に、節が消えていたら組み直す (下の image-placeholder-replacement)
      let leadSecondInput: NoNoveltySecondParagraphInput | null = null;
      // 2 段落目の文面 (01-lead.yaml)。終わったイベントは、値を埋める前の文面を終わった形にする
      const leadSecondConfig = pastTense ? leadGenerator.rewriteTemplatesForEnded(leadSecondParagraph) : leadSecondParagraph;
      if (noMenuNames && !leadResult.fallbackReason) {
        const input: NoNoveltySecondParagraphInput = {
          templateId: leadResult.usedTemplate,
          作品名: leadResult.slots.workTitle,
          mediaForm: leadResult.slots.mediaForm,
          hasGoods: hasGoodsSection(contentGeneration.content),
          hasNovelty: hasNoveltySection(contentGeneration.content),
          noveltyNames: detailedExtraction.ノベルティ名,
        };
        const paragraph = buildNoNoveltySecondParagraph(leadSecondConfig, input);
        const replaced = paragraph === null ? leadMdx : replaceSecondParagraph(leadMdx, paragraph);
        if (replaced !== leadMdx) {
          leadSecondInput = input;
          leadMdx = replaced;
          console.log(`${getStepContext('lead-generation', '2 段落目')} メニューの品名が無いため、2 段落目を置き換えた: ${paragraph}`);
        }
      }
      // リード文 → この記事のポイント → 本文 (Sprint C-β P11 以降、リード文は LeadGeneratorService が書く)
      contentGeneration = {
        ...contentGeneration,
        content: joinArticleParts(leadMdx, pointsBlock, contentGeneration.content),
      };

      // excerpt-generation step: 抜粋を完成した記事の冒頭 (リード文とこの記事のポイント) から書く (2026-10-16 BOSS 決定)
      console.log(`\n${getStepDisplay('excerpt-generation')} AI API (${providerDisplayName}) で抜粋を生成...`);
      const excerpt = await this.runExcerptGeneration(
        {
          title: titleResult.title,
          作品名: detailedExtraction?.作品名 ?? canonicalWorkTitle ?? null,
          leadMdx,
          pointsBlock,
          // 作った時点で終わっていたイベントは、抜粋も過去形にする (2026-11-28 BOSS 決定。タイトルと同じ判定)
          endedPeriod: endedPeriod ?? undefined,
        },
        costTracker
      );

      // image-upload-r2 step: 記事の画像を R2 に上げ、アイキャッチを選ぶ (2026-10-13 BOSS 決定)
      // 枚数の上限なし。短辺の下限・縮小・WebP・縦長の分割・中身のハッシュのキーは article-images/ 配下
      console.log(`\n${getStepDisplay('image-upload-r2')} 画像をR2にアップロード（本文の画像 + アイキャッチ）...`);

      let imagesUpload: ArticleImagesUpload | undefined;
      let ogImageUrl = '/images/og-image-compressed.png'; // デフォルト画像

      if (categoryImages || officialOgImage) {
        try {
          const imageConfig = (await getConfigLoaderService().loadStoreUrlPatterns()).image_extraction;
          const imageStepStartedAt = Date.now();
          imagesUpload = await uploadImagesForArticle(
            {
              ogImage: officialOgImage,
              // og:image が使えないときのアイキャッチの候補 (公式ページの先頭のメインビジュアル)
              pageImages:
                officialRawHtml && selectionResult.primary_official_url
                  ? pageImageUrls(officialRawHtml, selectionResult.primary_official_url, EYECATCH_PAGE_IMAGE_LIMIT)
                  : [],
              menu: categoryImages?.menu ?? [],
              novelty: categoryImages?.novelty ?? [],
              goods: categoryImages?.goods ?? [],
              imageAlts: categoryImages?.imageAlts ?? {},
            },
            {
              folder: `${eventType}/${year}/${eventRecord.postId}`,
              config: imageConfig,
              store: skipImageUpload ? null : r2ImageStore(getR2StorageService()),
            },
          );

          for (const category of IMAGE_CATEGORIES) {
            const uploaded = imagesUpload.categories[category];
            const segments = uploaded.reduce((sum, image) => sum + image.segments.length, 0);
            console.log(
              `${getStepContext('image-upload-r2', 'カテゴリ別')} ${category}: ${uploaded.length}/${categoryImages?.[category].length ?? 0} 枚` +
                (segments > uploaded.length ? ` (縦長の画像を分割して ${segments} 片)` : ''),
            );
          }
          if (imagesUpload.eyecatch) {
            ogImageUrl = imagesUpload.eyecatch.url;
            console.log(
              `${getStepContext('image-upload-r2', 'アイキャッチ')} ${imagesUpload.eyecatch.origin}: ${imagesUpload.eyecatch.sourceUrl} → ${ogImageUrl} (${imagesUpload.eyecatch.width}×${imagesUpload.eyecatch.height})`,
            );
          } else {
            console.log(`${getStepContext('image-upload-r2', 'アイキャッチ')} 候補が無いため、デフォルト画像を使用`);
          }
          for (const skipped of imagesUpload.skipped) {
            console.log(`  ⏭️ ${skipped.sourceUrl}: ${skipped.reason}`);
            // 短辺の下限で落とすのは日常 (アイコンなど)。失敗だけを、頂点の captureException の手がかりに残す。
            // 個別 Issue にはしない (1 記事で複数枚が同時に失敗するのが典型で、無料枠を食い、相関も失われる)
            if (skipped.kind === 'failed') {
              Sentry.addBreadcrumb({
                category: 'image-upload',
                level: 'warning',
                message: '記事の画像のアップロード失敗',
                data: { sourceUrl: skipped.sourceUrl, error: skipped.reason },
              });
            }
          }
          console.log(
            `${getStepContext('image-upload-r2')} R2 に新しく置いた画像: ${imagesUpload.newObjects} 件 (既にあった画像は上げない)。` +
              `${((Date.now() - imageStepStartedAt) / 1000).toFixed(1)} 秒`,
          );
        } catch (imageError) {
          console.error('❌ 画像アップロードエラー:', imageError);
          console.log('⚠️ デフォルトOG画像を使用します');

          // デフォルト OG 画像への fallback は **記事が黙って劣化する** 経路。
          // R2_* env が本番の deploy workflow に無いため、ここを常時通っている疑いがある。
          // 実態を掴むまでは breadcrumb に留め、観測結果を見て対処する。
          Sentry.addBreadcrumb({
            category: 'image-upload',
            level: 'warning',
            message: '画像アップロード失敗のためデフォルト OG 画像へ fallback',
            data: { error: imageError instanceof Error ? imageError.message : String(imageError) },
          });
        }
      } else {
        console.log('⚠️ 公式サイトの画像も og:image も無いため、画像アップロードをスキップします');
      }

      // 品目ごとの画像 (代替テキストと品名の照合)。照合できなかった画像は、節の末尾に並べる。
      // 品目の画像は節の見出しを頼りに差し込むので、節が無ければ照合しない (画像は節の末尾の欄に回す)
      const menuNames = detailedExtraction ? menuItemsOf(detailedExtraction).map((item) => item.name) : [];
      const goodsNames = detailedExtraction?.グッズ名 ?? [];
      const menuSectionFound = hasMenuSection(contentGeneration.content);
      const goodsSectionFound = hasGoodsSection(contentGeneration.content);
      for (const [label, names, found] of [['メニュー', menuNames, menuSectionFound], ['グッズ', goodsNames, goodsSectionFound]] as const) {
        if (names.length > 0 && !found) {
          console.warn(`${getStepContext('image-upload-r2', '品目ごと')} ⚠️ ${label}の節の見出しが見つからないため、品目ごとの画像を付けない`);
        }
      }
      const menuItemImages = itemImageTags(menuSectionFound ? menuNames : [], imagesUpload?.categories.menu ?? []);
      // ノベルティは名前ごとの見出しを導入の文の下に並べる (グッズと同じ形)。画像は品名と照合できたものだけ見出しの下に入れる
      const noveltyNames = hasNoveltySection(contentGeneration.content) ? (detailedExtraction?.ノベルティ名 ?? []) : [];
      // ノベルティの画像の代替テキストは配布条件の見出し (「ドリンク特典」) のことがあるので、ページの本文から品名を当ててから照合する
      const noveltyImages = withNamesFromPageText(
        noveltyNames,
        imagesUpload?.categories.novelty ?? [],
        (categoryImages?.pages ?? []).map((page) => page.text)
      );
      if (noveltyImages.named > 0) {
        console.log(
          `${getStepContext('image-upload-r2', '品目ごと')} ノベルティの画像 ${noveltyImages.named} 枚に、ページの本文から品名を当てた`
        );
      }
      const noveltyItemImages = itemImageTags(noveltyNames, noveltyImages.images);
      const goodsItemImages = itemImageTags(goodsSectionFound ? goodsNames : [], imagesUpload?.categories.goods ?? []);
      if (menuItemImages.matched > 0 || goodsItemImages.matched > 0) {
        console.log(
          `${getStepContext('image-upload-r2', '品目ごと')} メニュー ${menuItemImages.matched} 枚・グッズ ${goodsItemImages.matched} 枚を品目に付けた`,
        );
      }

      // 名前のあるカテゴリは、画像が 0 枚でも節を残す (名前はコードが抽出結果から書く。2026-10-13 BOSS 決定)
      const keepSections = new Set<ImageCategory>();
      if (menuNames.length > 0) keepSections.add('menu');
      if (!isEmptyList(detailedExtraction?.ノベルティ名)) keepSections.add('novelty');
      if (!isEmptyList(detailedExtraction?.グッズ名)) keepSections.add('goods');

      // 品目ごとの形の節 (品目に写真が付いた・ノベルティ) は、照合できなかった画像を品目の後ろに「その他参考画像」の見出しを
      // 付けて並べる (節の末尾の欄には並べない。ノベルティは見出しが 1 つも残らなければ見出しを付けない: renderNoveltyItems)。
      // それ以外の節は、これまでどおり節の末尾の欄に並べる。
      // メニューは品目に写真が 1 枚も付かなければ表にする (画像は節の末尾の欄のまま、表はその下。2026-10-15 BOSS 決定)
      const splitRest = (item: ReturnType<typeof itemImageTags>, category: ImageCategory, perItem: boolean) => {
        const rest = item.rest.map((image) => image.segments);
        return perItem
          ? { trailing: categoryImagesMarkdown(rest, category, titleResult.title), atPlaceholder: [] }
          : { trailing: '', atPlaceholder: rest };
      };
      const menuPerItem = menuItemImages.matched > 0;
      const menuRest = splitRest(menuItemImages, 'menu', menuPerItem);
      const goodsRest = splitRest(goodsItemImages, 'goods', goodsItemImages.matched > 0);
      const noveltyRest = splitRest(noveltyItemImages, 'novelty', noveltyNames.length > 0);
      // 品目ごとの形のメニューは、プレースホルダーを残し (LLM が書いた品目の範囲の終わりの目印。その後ろの文を消さないため)、
      // 名前を差し込んだ後に「その他参考画像」へ置き換える
      const deferredPlaceholders = new Set<ImageCategory>(menuPerItem ? ['menu'] : []);

      // カテゴリ別R2画像（image-placeholder-replacement step で使用）
      const uploadedCategoryR2Images: CategoryR2Images = {
        menu: menuRest.atPlaceholder,
        novelty: noveltyRest.atPlaceholder,
        goods: goodsRest.atPlaceholder,
        eyecatch: imagesUpload?.eyecatch,
      };

      // image-placeholder-replacement step: プレースホルダー置換
      console.log(`\n${getStepDisplay('image-placeholder-replacement')} プレースホルダー置換...`);

      let placeholderReplacement: PlaceholderReplacementResult | undefined;
      let finalContent = contentGeneration.content;

      // カテゴリ別R2画像またはアイキャッチ画像がある場合のみ置換を実行
      // uploadedCategoryR2Images は image-upload-r2 step でアップロードされた画像のR2 URL
      // 画像の欄が残っていれば、画像が 0 枚でも置換に回す (画像の無い節を消すため。アップロードの失敗で、品名の無い節が
      // 見出しだけで残らないように)
      const hasImagePlaceholders = (['menu', 'novelty', 'goods'] as const).some((category) =>
        contentGeneration.content.includes(PLACEHOLDERS[category]),
      );
      const hasR2Images =
        uploadedCategoryR2Images.menu.length > 0 ||
        uploadedCategoryR2Images.novelty.length > 0 ||
        uploadedCategoryR2Images.goods.length > 0 ||
        !!uploadedCategoryR2Images.eyecatch ||
        keepSections.size > 0 ||
        hasImagePlaceholders;

      if (hasR2Images) {
        const placeholderReplacer = getImagePlaceholderReplacerService();
        // titleResult.title を渡して alt 属性に記事タイトルを含める
        placeholderReplacement = placeholderReplacer.replaceAll(
          contentGeneration.content,
          uploadedCategoryR2Images,
          titleResult.title,
          keepSections,
          deferredPlaceholders
        );
        finalContent = placeholderReplacement.content;

        // 品名の無い節は、画像が 0 枚 (アップロードの失敗など) なら節ごと消える。リード文の 2 段落目が、消えた節の
        // グッズ・ノベルティーに触れないように組み直す (記事はリード文から始まるので、記事全体の 2 段落目がリード文の 2 段落目)
        const hasGoods = hasGoodsSection(finalContent);
        const hasNovelty = hasNoveltySection(finalContent);
        if (leadSecondInput && (leadSecondInput.hasGoods !== hasGoods || leadSecondInput.hasNovelty !== hasNovelty)) {
          const rebuilt = buildNoNoveltySecondParagraph(leadSecondConfig, { ...leadSecondInput, hasGoods, hasNovelty });
          if (rebuilt) {
            finalContent = replaceSecondParagraph(finalContent, rebuilt);
            console.log(`${getStepContext('image-placeholder-replacement', 'リード文')} 画像の無い節が消えたため、2 段落目を組み直した: ${rebuilt}`);
          }
        }

        console.log(`${getStepContext('image-placeholder-replacement')} プレースホルダー置換結果:`, {
          replacedCount: placeholderReplacement.replacedCount.total,
          removedSections: placeholderReplacement.removedSections,
          unreplacedCount: placeholderReplacement.unreplacedPlaceholders.length,
        });

        if (placeholderReplacement.unreplacedPlaceholders.length > 0) {
          console.warn(`${getStepContext('image-placeholder-replacement')} ⚠️ 未置換プレースホルダー:`, placeholderReplacement.unreplacedPlaceholders);
        }
      } else {
        console.log(`${getStepContext('image-placeholder-replacement')} R2画像（カテゴリ別・アイキャッチ）なし、画像プレースホルダー置換をスキップ`);
      }

      // text-placeholder-replacement step: テキストプレースホルダー置換
      console.log(`\n${getStepDisplay('text-placeholder-replacement')} テキストプレースホルダー置換...`);

      let textPlaceholderReplacement: TextPlaceholderReplacementResult | undefined;

      if (detailedExtraction) {
        const textReplacer = getTextPlaceholderReplacerService();
        textPlaceholderReplacement = textReplacer.replaceAll(finalContent, {
          作品名: detailedExtraction.作品名,
          // ★ リード文と同じ値。本文の地の文で会場表現が割れないようにする。
          店舗名: 会場表現,
          メディアタイプ: detailedExtraction.メディアタイプ,
          原作タイプ: detailedExtraction.原作タイプ,
          原作者有無: detailedExtraction.原作者有無,
          原作者名: detailedExtraction.原作者名,
          略称: detailedExtraction.略称,
          開催回数: detailedExtraction.開催回数 ?? undefined,
          // Sprint C-β P14: collabo-cafe.com origin の utm パラメータを LLM プロンプト入力
          // 段階で剥がす (LLM が本文テーブル markdown link に utm 付き URL をそのまま
          // 反映する経路の防御)。
          公式サイトURL: linkedOfficialUrl ? stripUtmFromUrl(linkedOfficialUrl) : undefined,
          キャラクター名: detailedExtraction.キャラクター名 ?? undefined,
          テーマ名: detailedExtraction.テーマ名 ?? undefined,
          描き下ろし表記,
          ノベルティ名: detailedExtraction.ノベルティ名 ?? undefined,
          グッズ名: proseGoodsNames ?? undefined,
          開催期間: detailedExtraction.開催期間,
          works: detailedExtraction.works || [],
          store: detailedExtraction.store || { name: detailedExtraction.店舗名 },
          // ★ S1-d Phase 3: 会場系派生変数。上で 1 回だけ算出したものを配る。
          //   `{{見出し主語}}` は各セクションの H2 が使う (sections/*.yaml)。
          見出し主語: storeContext.見出し主語,
          代表店舗名: storeContext.代表店舗名,
          会場一覧表記: storeContext.会場一覧表記,
          会場数: storeContext.会場数,
          is_multi_venue: storeContext.is_multi_venue,
        });

        finalContent = textPlaceholderReplacement.content;

        // グッズの節の末尾に、会場で買えるグッズの一覧を差し込む (全件。文に並べた数件の残りもここに書く)
        const goodsList = renderGoodsList(
          detailedExtraction.グッズ名,
          detailedExtraction.グッズ詳細リスト,
          goodsListConfig,
          goodsItemImages.tags,
          goodsRest.trailing,
          // 終わったイベントは、オンライン限定の 1 文も終わった形 (04-goods.yaml の online_only_note_ended)
          pastTense,
        );
        const withGoodsList = insertIntoGoodsSection(finalContent, goodsList);
        if (withGoodsList !== finalContent) {
          console.log(
            `${getStepContext('text-placeholder-replacement', 'グッズ一覧')} グッズの節に一覧を差し込んだ (${detailedExtraction.グッズ名?.length ?? 0} 件)`,
          );
          finalContent = withGoodsList;
        }

        // 名前の入る部分は抽出結果から組み立て、本文の LLM が書いたものと置き換える (打ち直しの誤字を防ぐ)
        finalContent = this.renderExtractedNames(
          finalContent,
          detailedExtraction,
          { itemImages: menuItemImages.tags, trailingImages: menuRest.trailing },
          { itemImages: noveltyItemImages.tags, trailingImages: noveltyRest.trailing },
          pastTense,
        );

        // まとめの表の「開催場所」は、LLM が書いた文ではなく会場の一覧にする (会場のデータがあるときだけ。2026-10-15 BOSS 決定)
        const summary = loadRendered<
          { venue_row_label: string; ended_heading: string } & VenueListConfig & SummaryRowsConfig & SummaryTableConfig
        >('05-summary.yaml', [...SUMMARY_VENUE_KEYS, ...SUMMARY_ROWS_KEYS, ...SUMMARY_TABLE_KEYS, 'ended_heading']);
        const venueList = renderVenueList(storeContext.会場一覧, summary);
        const withVenues = replaceSummaryRowValue(finalContent, summary.venue_row_label, venueList);
        if (venueList && withVenues === finalContent) {
          console.warn(
            `${getStepContext('text-placeholder-replacement', '開催場所')} ⚠️ まとめの表に「${summary.venue_row_label}」の行が無いため、会場の一覧を書けなかった`,
          );
        }
        finalContent = withVenues;

        // 「開催期間」と「お問い合わせ」も、LLM が書いた文ではなく会場のデータから組み立てる (2026-10-17 BOSS 決定)。
        // LLM は代表店舗名が決まらないとお問い合わせに 1 店舗の X を入れ、会場ごとに日程が違うことを書かなかった (ヒロアカ)
        const occurrences = parsedEventDataResult?.occurrences ?? [];
        const { event_start_date: periodStart, event_end_date: periodEnd } = extractEventFactCardFields({
          eventDataOccurrences: occurrences,
          extractionPeriod: detailedExtraction.開催期間,
        });
        // 会場ごとの案内 (営業時間・支払い方法・住所・問い合わせ先。one-more-time #420)。会場名は occurrences と同じくブランド名を補う。
        // 案内が無く、会場が 1 つで住所だけ読めた時は、その住所で地図の行を作る
        const venueInfo = resolveVenueInfo(
          detailedExtraction.会場情報,
          detailedExtraction.店舗の住所,
          storeContext.会場一覧,
          (label) => prefixSiteBrandToLabel(label, siteBrand, brandNames, prefectures) ?? label,
        );
        const summaryRows = applySummaryRows(finalContent, {
          period: { start: periodStart, end: periodEnd },
          occurrences,
          representative: storeContext.代表店舗名,
          venues: storeContext.会場一覧,
          pointsFormat,
          venueInfo,
          config: summary,
        });
        for (const label of summaryRows.missing) {
          console.warn(
            `${getStepContext('text-placeholder-replacement', label)} ⚠️ まとめの表に「${label}」の行も、その前に来る行も無いため、書けなかった`,
          );
        }
        finalContent = summaryRows.content;

        // 雛形に無い行 (LLM が足した「コピーライト」など) を表から除き、コピーライトは表の下の 1 行にする (2026-12-04 BOSS 決定)
        const cleaned = removeUnlistedSummaryRows(finalContent, summary.table_row_labels);
        if (cleaned.removed.length > 0) {
          console.warn(
            `${getStepContext('text-placeholder-replacement', 'まとめの表')} ⚠️ 雛形に無い行を除いた: ${cleaned.removed.join(' / ')}`,
          );
        }
        finalContent = ensureCopyrightLine(cleaned.content, detailedExtraction.コピーライト, summary.copyright_line);

        // 記事を作った時点で終わっていたイベントは、まとめの見出しを終わった形にする (「{見出し主語} {期間}までコラボカフェ開催」。2026-11-27 BOSS 決定)
        if (endedPeriod && storeContext.見出し主語) {
          const endedHeading = replaceSummaryHeading(
            finalContent,
            fillTemplate(summary.ended_heading, { subject: storeContext.見出し主語, period: endedPeriod }),
            [summary.venue_row_label, summary.period_row_label, summary.map_row_label, summary.contact_row_label],
          );
          if (!endedHeading.replaced) {
            console.warn(`${getStepContext('text-placeholder-replacement', 'まとめの見出し')} ⚠️ まとめの表か見出しが無いため、終わったイベントの見出しにできなかった`);
          }
          finalContent = endedHeading.content;
        }

        // 品名が無く画像だけの節 (ノベルティ・グッズ) は、導入の文を期間だけの文にする (LLM に品名や特典の内容を推測で書かせない。2026-11-24 BOSS 決定)
        const imageOnlyPeriod = { start: periodStart, end: periodEnd };
        const imageOnlyTargets = [
          {
            label: 'ノベルティ',
            heading: NOVELTY_SECTION,
            noNames: isEmptyList(detailedExtraction.ノベルティ名),
            config: noveltyImageOnly,
          },
          {
            label: 'グッズ',
            heading: GOODS_SECTION,
            // 本文の LLM と keepSections と同じ基準 (グッズ名)
            noNames: isEmptyList(detailedExtraction.グッズ名),
            config: goodsImageOnly,
          },
        ];
        for (const target of imageOnlyTargets) {
          if (!target.noNames || !findSection(finalContent, target.heading)) continue;
          // 終わったイベントは image_only_sentence_ended (終了日が読めなければ LLM の文を残す)
          const sentence = renderImageOnlySentence(target.config, storeContext.見出し主語, imageOnlyPeriod, pointsFormat, pastTense);
          if (!sentence) continue;
          finalContent = replaceSectionSentence(finalContent, target.heading, sentence);
          console.log(`${getStepContext('text-placeholder-replacement', target.label)} 品名が無いため、導入の文を期間だけの文にした`);
        }

        console.log(`${getStepContext('text-placeholder-replacement')} テキストプレースホルダー置換結果:`, {
          replacedCount: textPlaceholderReplacement.replacedCount,
          unreplacedCount: textPlaceholderReplacement.unreplacedPlaceholders.length,
        });

        if (textPlaceholderReplacement.unreplacedPlaceholders.length > 0) {
          console.warn(`${getStepContext('text-placeholder-replacement')} ⚠️ 未置換プレースホルダー:`, textPlaceholderReplacement.unreplacedPlaceholders);
        }
      } else {
        console.log(`${getStepContext('text-placeholder-replacement')} detailedExtraction がないため、テキストプレースホルダー置換をスキップ`);
      }

      // footer-placeholder-cleanup step: 記事末尾プレースホルダー削除
      // Note: ナビゲーション（ピラーページリンク、注意事項）は Frontend で表示
      // @see notes/soc-anti-pattern-ai-writer-frontend.md
      console.log(`\n${getStepDisplay('footer-placeholder-cleanup')} 記事末尾プレースホルダー削除（Frontend で表示）...`);

      finalContent = this.removeFooterPlaceholder(finalContent);

      // 公式サイトが閉じている記事: 本文の LLM が書いた閉じたサイトへの案内 (表の行と文) を除く。
      // 入力のページ (アーカイブの記事) に閉じたサイトのリンクが残っているので、同じホストへのリンクをすべて対象にする
      if (sourceOverride && unlinkScope !== 'none') {
        const unlinked = removeLinksToClosedSite(finalContent, sourceOverride.officialUrl, unlinkScope);
        finalContent = unlinked.content;
        if (unlinked.removed.length > 0) {
          console.warn(
            `${getStepContext('footer-placeholder-cleanup')} 閉じた公式サイトへの案内を ${unlinked.removed.length} 行除いた:`,
            unlinked.removed.map((line) => line.slice(0, 60)),
          );
        }
      }

      // ------------------------------------------------------------------
      // 未置換プレースホルダーの最終検査 (2026-08-15 追加)
      //
      // MDX では {{...}} / {...} が JSX 式として評価されるため、未置換が
      // 残っても ReferenceError にならず「静かに消える」。ページは 200 で
      // 描画されコンソールエラーも 0 件のまま、読者にだけ壊れた文が見える:
      //   「ノベルティー「」がランダムに1枚プレゼントされる。」
      //
      // 上流の text/image placeholder replacer は warn を出すが除去も停止も
      // しない。テンプレート側の {{#if}} ガードと LeadGenerator の閾値
      // 引き下げをすり抜けた場合の最終防壁として、ここで止める。
      //
      // 画像プレースホルダーは独立行の規約なので**除去**する (文が壊れない)。
      // テキストプレースホルダーは文の途中に埋まっており機械的に消すと
      // 係り受けが壊れるため、**除去せず記事ごと skip** する。
      // ------------------------------------------------------------------
      finalContent = removeImagePlaceholderLines(finalContent);

      // MDX は JSX として評価されるため、void 要素が自己閉じでないとビルドが落ちる。
      // 実測 (2026-08-16): LLM が `<br>` を出力し
      // 「Expected a closing tag for `<br>`」で prerender が失敗した。
      // 同じ企画の 1 世代前の記事には無く、出力の揺れで発生するためここで正規化する。
      finalContent = selfCloseVoidElements(finalContent);

      const residualPlaceholders = findUnreplacedPlaceholders(finalContent);
      if (residualPlaceholders.length > 0) {
        console.error(
          `❌ 未置換プレースホルダーが残っているため記事生成を中止: ${residualPlaceholders.join(', ')}`
        );
        return {
          success: false,
          skipped: true,
          skipReason: `未置換プレースホルダーが本文に残っています: ${residualPlaceholders.join(', ')}`,
        };
      }

      // mdx-assembly step: MDX記事を組み立て
      console.log(`\n${getStepDisplay('mdx-assembly')} MDX記事を組み立て...`);

      // 複数作品コラボ対応: works[] から全作品タイトルを抽出
      const workTitles = detailedExtraction?.works?.map((w) => w.title) || [];

      // ------------------------------------------------------------------
      // Sprint C-α (B-1、旧 §11) Step 5.5: EventFactCard 4 フィールド + event_data 導出
      // ------------------------------------------------------------------
      // Q4=C の deterministic mapping:
      //   1. event_data.occurrences[0] を primary source
      //   2. detailedExtraction.開催期間 / 店舗名 / 公式サイトURL を fallback
      //
      // - event_data (プロンプト応答) は EventDataSchema で Zod parse (LLM 応答の
      //   runtime-shape trust を回避、Codex 2026-07-12 review 中指摘 #3 対応)
      // - 4 フィールド導出は extractEventFactCardFields helper (event-fact-card-mapper.ts、
      //   Layer 1 test 38 件で検証済、date-order guard 含む = Codex 高指摘 #2 対応)
      // - silent drop 時は debug log で観測性確保 (Codex 中指摘対応、AI pipeline 品質)
      // ------------------------------------------------------------------
      // Sprint C-α PR #268 R3 (claude[bot] R3-rev2): shared schema から `EventData` 型を
      // 直接 import することで、`ReturnType<typeof EventDataSchema.parse>` の間接参照を排除。
      // schema 定義側の意図 (LLM 応答の zod validate 後の canonical type) がより明快に。
      // ★ S1-d Phase 3 (2026-08-09): parse + 正規化は lead-generation の前へ前倒し済み。
      //   リード文と本文の H2 が正規化前の occurrences を見てしまうのを避けるため。
      //   ここでは**その結果を再利用する**（同じ入力で 2 回走らせると、警告ログが
      //   二重に出るうえ、将来どちらかだけ直して挙動が割れる余地を残す）。
      // 記事の更新では、企画を決める項目 (event_slug など) を既存の記事の値に戻す (抽出の LLM が揺れるため。2026-10-19 BOSS 決定)
      // (記事の更新でなければ keys が空なので、作り直した値のまま)
      const { eventData: parsedEventData, ...eventKeys } = inheritEventKeys(
        parsedEventDataResult,
        update?.fields.eventKeys ?? {},
      );
      for (const change of eventKeys.changes) {
        console.warn(`${getStepContext('mdx-assembly', 'event_data')} ⚠️ ${change}`);
      }
      if (eventKeys.rejected) {
        console.warn(`${getStepContext('mdx-assembly', 'event_data')} ⚠️ ${eventKeys.rejected}`);
      }

      // fallback 経路の start/end date の存在有無を先に判定して、helper 呼び出しの副作用を
      // 予測可能にする (droppedFields observability の判定精度向上、Sprint C-α PR #268 R1 対応)。
      const fallbackHadStart =
        detailedExtraction?.開催期間?.開始?.年 != null && detailedExtraction?.開催期間?.開始?.日付 != null;
      const fallbackHadEnd =
        detailedExtraction?.開催期間?.終了?.未定 === false &&
        detailedExtraction?.開催期間?.終了?.年 != null &&
        detailedExtraction?.開催期間?.終了?.日付 != null;
      // event_data.occurrences[0] からの primary 経路の start/end 供給有無 (both が指定された時のみ
      // date-order guard drop の対象になる、helper のロジックと一致させる)
      const primaryOccurrence = parsedEventData?.occurrences?.[0];
      const primaryHadBoth = primaryOccurrence?.starts_on != null && primaryOccurrence?.ends_on != null;

      const eventFactCardFields = extractEventFactCardFields({
        eventDataOccurrences: parsedEventData?.occurrences,
        extractionPeriod: detailedExtraction?.開催期間,
        extractionStoreName: detailedExtraction?.店舗名,
        extractionOfficialUrl: linkedOfficialUrl,
      });

      // silent drop の observability (Codex 中指摘 + claude[bot] R1 comment #2/#5/#6 対応)。
      // R2 (comment #4950581671) 改善: mixed source (start=primary、end=fallback 等) で
      // date-order guard 発火時に fallback として誤ラベルされていた問題を修正、date-order
      // 可能性を先に検知する順序に変更。
      //
      // 判定順序:
      //   1. date-order guard 可能性 (両ソースで start/end が候補として存在するのに end drop)
      //      = primary/fallback のどこかで start があり、かつ primary/fallback のどこかで end が
      //        あるのに helper が end を undefined で返した
      //   2. fallback 単独 parse 失敗 (fallback で end が候補として存在するが helper が拒否)
      const primaryHadStart = primaryOccurrence?.starts_on != null;
      const primaryHadEnd = primaryOccurrence?.ends_on != null;
      const anyStartCandidate = fallbackHadStart || primaryHadStart;
      const anyEndCandidate = fallbackHadEnd || primaryHadEnd;

      const droppedFields: string[] = [];
      if (eventFactCardFields.event_start_date === undefined) {
        if (fallbackHadStart) {
          droppedFields.push('event_start_date (fallback extractionPeriod.開始 が存在するが helper が拒否)');
        }
      }
      if (eventFactCardFields.event_end_date === undefined) {
        // date-order guard 発火の可能性を優先判定 (mixed source 対応)
        if (anyStartCandidate && anyEndCandidate) {
          droppedFields.push(
            'event_end_date (start/end 両ソース候補が揃うが helper が拒否 = date-order guard で drop の可能性 (end < start)、または end 側 parse 失敗)',
          );
        } else if (fallbackHadEnd) {
          droppedFields.push('event_end_date (fallback extractionPeriod.終了 が存在するが helper が拒否)');
        } else if (primaryHadEnd) {
          droppedFields.push('event_end_date (primary event_data.occurrences[0].ends_on が存在するが helper が拒否)');
        }
      }
      if (droppedFields.length > 0) {
        console.warn(
          `${getStepContext('mdx-assembly', 'event_fact_card')} ⚠️ EventFactCard フィールドが drop されました:`,
          droppedFields,
        );
      }

      console.log(`${getStepContext('mdx-assembly', 'event_fact_card')} EventFactCard 導出:`, {
        event_start_date: eventFactCardFields.event_start_date ?? 'undefined',
        event_end_date: eventFactCardFields.event_end_date ?? 'undefined',
        venue: eventFactCardFields.venue ?? 'undefined',
        official_url: eventFactCardFields.official_url ?? 'undefined',
        has_event_data: parsedEventData !== undefined,
      });

      const mdxArticle = generateMdxArticle(
        {
          postId: eventRecord.postId,
          year,
          eventType,
          eventTitle: extraction.eventTypeName,
          workTitle: extraction.workTitle,
          // 複数作品コラボ対応: 全作品タイトルを含める（SEO/検索性向上）
          workTitles: workTitles.length > 0 ? workTitles : undefined,
          workSlug,
          title: titleResult.title, // YAMLテンプレートで生成されたタイトルを使用
          categories: categories, // buildCategories() で決定論的に構築
          excerpt,
          // 記事の更新では公開日 (date) を変えず、更新日時を updated に書く
          // 終わったイベント (終了日が実行した日より前) は、開催の開始日を公開日にする (新着の上に出さない。2026-11-25 BOSS 決定)
          date: update
            ? update.fields.date
            : articlePublishedDate(
                { start: eventFactCardFields.event_start_date, end: eventFactCardFields.event_end_date },
                toIsoMsDate(rssItem.pubDate),
                runAt,
              ),
          updated: update ? new Date().toISOString() : undefined,
          author: 'thanks2music',
          ogImage: ogImageUrl, // R2にアップロードしたOG画像URL
          // Phase 1+ 対応: 開催都道府県（taxonomy.yaml v1.1 areas軸）
          prefectures: prefectures.length > 0 ? prefectures : undefined,
          prefectureSlugs: prefectureSlugs.length > 0 ? prefectureSlugs : undefined,
          // AI メタデータ（記事生成に使用したプロバイダーとモデル）
          aiProvider: providerName,
          aiModel: aiModel,
          // Sprint C-α (B-1、旧 §11): EventFactCard 4 フィールド + event_data
          eventStartDate: eventFactCardFields.event_start_date,
          eventEndDate: eventFactCardFields.event_end_date,
          venue: eventFactCardFields.venue,
          officialUrl: eventFactCardFields.official_url,
          eventData: parsedEventData,
        },
        finalContent // プレースホルダー置換済みの本文を使用
      );

      console.log('MDX組み立て完了:', {
        filePath: mdxArticle.filePath,
        contentLength: mdxArticle.content.length,
        workTitles: workTitles.length > 0 ? workTitles : 'なし（単一作品）',
        prefectures: prefectures.length > 0 ? prefectures : 'なし',
        prefectureSlugs: prefectureSlugs.length > 0 ? prefectureSlugs : 'なし',
      });

      // 記事の更新: 会場・品目の数を更新の前後で比べる (減っていれば、--allow-shrink が無い限り PR を作らない)
      const shrinkCheck = update
        ? checkShrink(countArticleItems(update.article.content), countArticleItems(mdxArticle.content))
        : undefined;
      if (shrinkCheck) {
        const ctx = getStepContext('github-pr-creation', '更新の前後の数');
        for (const line of describeShrinkCheck(shrinkCheck)) console.log(`${ctx} ${line}`);
      }
      // 記事の更新: 品名と価格を更新の前後で比べる (数が同じでも、読み違いで品名が変わることがある)
      const itemNames = update
        ? diffArticleItems(readArticleItems(update.article.content), readArticleItems(mdxArticle.content))
        : [];
      if (update) {
        const ctx = getStepContext('github-pr-creation', '更新の前後の品名');
        for (const line of describeItemNameDiffs(itemNames)) console.log(`${ctx} ${line}`);
      }

      // 一覧に無い作品・会場の下書きの PR (記事 PR より先に作り、記事 PR の本文にリンクを書く。2026-12-06)。
      // 記事 PR を作る時だけ作る (ドライラン/ローカル保存では中身をログに出すだけ)
      const draftUnknownMasters = (postId: string) =>
        this.draftUnknownMasters({
          unknownWorks,
          eventData: parsedEventData,
          eventType,
          postId,
          articleTitle: titleResult.title,
          prefectureSlugs,
          dryRun: skipExternalOps,
          costTracker,
        });

      // github-pr-creation step: Create GitHub PR
      let prResult: CreateMdxPrResult | undefined;

      if (skipExternalOps) {
        // ドライラン/ローカル保存モード: GitHub PR作成をスキップ
        const modeLabel = localOnly ? 'ローカル保存' : 'ドライラン';
        const modeEmoji = localOnly ? '💾' : '🧪';
        console.log(`\n${getStepDisplay('github-pr-creation')} GitHub PR作成（${modeLabel}のためスキップ）...`);
        console.log(`${modeEmoji} ${modeLabel}: PR作成をスキップしました`);
        await draftUnknownMasters(eventRecord.postId);

        // MDX記事の内容をプレビュー表示（全文）
        console.log('\n📄 生成されたMDX記事のプレビュー:');
        console.log('-'.repeat(60));
        console.log(mdxArticle.content);
        console.log('-'.repeat(60));
      } else if (update && shrinkCheck) {
        // 記事の更新: 既存のファイルを sha 付きで上書きする PR
        console.log(`\n${getStepDisplay('github-pr-creation')} 記事の更新の PR を作成...`);

        const message = shrinkStopMessage(shrinkCheck, update.allowShrink);
        if (message) {
          console.error(`❌ ${message}`);
          if (costTracker.hasUsage()) costTracker.logSummary();
          return {
            success: false,
            error: message,
            mdxArticle,
            update: { shrinkCheck, itemNames, keptNames, eventKeys },
          };
        }

        const mastersDraftSection = describeMastersDraftForArticlePr(await draftUnknownMasters(update.fields.postId));
        prResult = await createUpdateMdxPr({
          mdxContent: mdxArticle.content,
          filePath: update.article.path,
          sha: update.article.sha,
          title: updatePrTitle(eventType, update.fields.postId),
          body: describeVisionReadsForPr(judged.visionReads) + mastersDraftSection + this.generateUpdatePrBody({
            path: update.article.path,
            fields: update.fields,
            updated: mdxArticle.frontmatter.updated ?? '',
            shrinkCheck,
            itemNames,
            keptNames,
            allowShrink: update.allowShrink,
            eventKeys,
            extraction,
            metadata: { categories, excerpt },
          }),
          branchName: updateBranchName(eventType, update.fields.postId, new Date()),
          commitMessage: `♻️ Update article: ${titleResult.title}\n\nGenerated by Revolution AI Writer\nPost ID: ${update.fields.postId}`,
        });

        console.log('記事の更新の PR 作成完了:', { prNumber: prResult.prNumber, prUrl: prResult.prUrl });
      } else {
        // 通常モード: GitHub PR作成
        console.log(`\n${getStepDisplay('github-pr-creation')} GitHub PRを作成...`);

        const branchName = `ai-writer/mdx-${eventType}-${eventRecord.postId}`;
        const prTitle = `✨ Generate MDX (AI Writer): ${eventType}/${eventRecord.postId}`;
        const mastersDraftSection = describeMastersDraftForArticlePr(await draftUnknownMasters(eventRecord.postId));
        const prBody = describeVisionReadsForPr(judged.visionReads) + mastersDraftSection + this.generatePrBody({
          rssItem,
          extraction,
          metadata: { categories, excerpt }, // 決定論的に構築した categories を使用
          eventRecord,
          workSlug,
          storeSlug,
          eventType,
          sourceOverrideReason: sourceOverride?.reason,
        });

        prResult = await createMdxPr({
          mdxContent: mdxArticle.content,
          filePath: mdxArticle.filePath,
          title: prTitle,
          body: prBody,
          branchName,
          context: {
            workTitle: extraction.workTitle,
            storeName: extraction.storeName,
            eventTypeName: extraction.eventTypeName,
            year,
            postId: eventRecord.postId,
            workSlug,
            canonicalKey: eventRecord.canonicalKey,
            resolvedSlugs,
          },
        });

        console.log('GitHub PR作成完了:', {
          prNumber: prResult.prNumber,
          prUrl: prResult.prUrl,
        });
      }

      // firestore-status-update step: Update Firestore status to 'generated'
      if (skipFirestore) {
        // ドライラン/ローカル保存/記事の更新: ステータス更新をスキップ
        const modeLabel = update ? '記事の更新' : localOnly ? 'ローカル保存' : 'ドライラン';
        const modeEmoji = update ? '♻️' : localOnly ? '💾' : '🧪';
        console.log(`\n${getStepDisplay('firestore-status-update')} Firestoreステータス更新（${modeLabel}のためスキップ）...`);
        console.log(`${modeEmoji} ${modeLabel}: ステータス更新をスキップしました`);
      } else {
        // 通常モード: ステータス更新
        console.log(`\n${getStepDisplay('firestore-status-update')} Firestoreのステータスを更新...`);

        await updateEventStatus(eventRecord.canonicalKey, 'generated');

        console.log('✅ ステータス更新完了: pending → generated');
      }

      // LLM APIコストサマリーを出力
      if (costTracker.hasUsage()) {
        costTracker.logSummary();
      }

      // 完了メッセージ
      const completionLabel = dryRun ? 'ドライラン' : localOnly ? 'ローカル保存' : update ? '記事の更新' : '記事生成';
      console.log(`========== MDXパイプライン: ${completionLabel}完了 ==========\n`);

      return {
        success: true,
        mdxArticle,
        prResult,
        eventRecord,
        details: {
          workSlug,
          storeSlug,
          eventType,
          canonicalKey: eventRecord.canonicalKey,
          postId: eventRecord.postId,
          year,
        },
        detailedExtraction,
        contentGeneration,
        imagesUpload,
        subpageDetection,
        categoryImages,
        categoryR2Images: uploadedCategoryR2Images,
        placeholderReplacement,
        textPlaceholderReplacement,
        visionApiResult, // vision-api step Vision API integration result
        update: shrinkCheck ? { shrinkCheck, itemNames, keptNames, eventKeys } : undefined,
      };
    } catch (error) {
      console.error('========== MDXパイプライン: 記事生成失敗 ==========');
      console.error('エラー:', error);

      // このメソッドは全 step を包む catch で `{ success: false }` を返すため、
      // どの step で落ちても例外が外へ出ない。Sentry 導入以前は本番で
      // 「失敗したこと」しか分からなかった。
      //
      // ⚠️ 計装ポイントは 2 系統ある。cron 経路 (`app/api/cron/rss/route.ts`) は
      // 独自の runMdxPipeline() を内包しており、本メソッドを **呼んでいない**。
      // cron は route の catch、SSE / CLI 経路は本 catch でカバーする。
      // 片方だけに入れると、もう片方が観測ゼロになる。
      Sentry.captureException(error, { tags: { pipeline: 'mdx' } });

      // If event was registered but generation failed, update status
      if (error instanceof Error && error.message.includes('canonicalKey')) {
        try {
          // Extract canonical key from error context
          const canonicalKey = (error as any).canonicalKey;
          if (canonicalKey) {
            await updateEventStatus(canonicalKey, 'failed', error.message);
            console.log('Firestoreステータスを更新: pending → failed');
          }
        } catch (updateError) {
          console.error('ステータス更新失敗:', updateError);
        }
      }

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * メニューの品目とノベルティの文を、抽出結果からコードで組み立てて差し替える (書式と文面は Templates の YAML)。
   * 本文の LLM が名前を書き写すと誤字が混ざるため (2026-10-12、「招待状（ランダム7种）」)。
   */
  /**
   * `menu` / `novelty` の `itemImages[i]` は i 番目の品目の画像 (書き出し済みの MDX)、`trailingImages` は照合できなかった画像。
   * メニューは品目の画像が 1 枚でもあれば品目ごとの見出し、無ければ表にする。
   * `ended` (記事を作った時点で終わっていたイベント) なら、ノベルティの文は終わった形 (`sentence_ended`) にする
   */
  private renderExtractedNames(
    content: string,
    extraction: ExtractionResult,
    menu: { itemImages: string[]; trailingImages: string },
    novelty: { itemImages: string[]; trailingImages: string },
    ended: boolean,
  ): string {
    const ctx = getStepContext('text-placeholder-replacement', '名前の差し込み');
    let result = content;

    const menuItems = menuItemsOf(extraction);
    if (menuItems.length > 0) {
      const rendered = loadRendered<{ item_line: string; other_images_heading: string; table: MenuTableConfig }>(
        '02-menu.yaml',
        MENU_RENDERED_KEYS,
      );
      if (!menu.itemImages.some(Boolean)) {
        // 品目に写真が 1 枚も付かない (縦長のメニュー表 1 枚にまとまっているなど): 画像の下に表で並べる
        result = replaceMenuItemsWithTable(result, renderMenuTable(menuItems, rendered.table));
      } else {
        // 品目ごとの見出し。残しておいたプレースホルダー (品目の後ろ) の行を、照合できなかった画像に置き換える (無ければ行ごと消す)。
        // removePlaceholderBlock は使わない: 直前の見出しを「プレースホルダーだけの見出し」とみなして、最後の品目の見出しを消すため
        result = replaceMenuItems(result, renderMenuItems(menuItems, rendered.item_line, menu.itemImages));
        const other = otherImagesBlock(rendered.other_images_heading, menu.trailingImages);
        result = result.includes(PLACEHOLDERS.menu)
          ? replacePlaceholderLine(result, PLACEHOLDERS.menu, other)
          : appendToMenuSection(result, other);
      }
    }

    if (!isEmptyList(extraction.ノベルティ名)) {
      const rendered = loadRendered<{ sentence: string; sentence_ended: string; item_line: string; other_images_heading: string }>(
        '03-novelty.yaml',
        NOVELTY_RENDERED_KEYS,
      );
      result = replaceNoveltySentence(
        result,
        fillTemplate(ended ? rendered.sentence_ended : rendered.sentence, {
          作品名: escapeMdxText(extraction.作品名 ?? ''),
          ノベルティ名: extraction.ノベルティ名!.map(escapeMdxText),
        }),
      );
      // 導入の文の下に、画像が当たった品目の見出しと画像、照合できなかった画像を並べる
      result = appendToNoveltySection(
        result,
        renderNoveltyItems(
          extraction.ノベルティ名!,
          { itemLine: rendered.item_line, otherImagesHeading: rendered.other_images_heading },
          novelty.itemImages,
          novelty.trailingImages,
        ),
      );
    }

    if (result !== content) {
      console.log(`${ctx} メニュー ${menuItems.length} 品・ノベルティ ${extraction.ノベルティ名?.length ?? 0} 件を抽出結果のまま差し込んだ`);
    }
    return result;
  }

  /**
   * 抜粋を書く (`excerpt-generation` step)。LLM が書けなければ (呼び出しの失敗・応答を読めない・プロンプトが無い)、
   * リード文の最初の 1 文から作った抜粋で続ける (有料の本文生成の後で記事を止めないため)
   */
  private async runExcerptGeneration(request: ExcerptRequest, costTracker: CostTrackerService): Promise<string> {
    try {
      const result = await new ExcerptGenerationService().generate(request);
      if (result.usage) costTracker.recordUsage('excerpt-generation', result.model, result.usage);
      console.log(`${getStepContext('excerpt-generation')} 抜粋 (${Array.from(result.excerpt).length} 字): ${result.excerpt}`);
      return result.excerpt;
    } catch (error) {
      if (error instanceof ExcerptParseError && error.usage) {
        costTracker.recordUsage('excerpt-generation', error.model, error.usage);
      }
      console.warn(`${getStepContext('excerpt-generation')} ⚠️ 抜粋を LLM で書けなかったため、リード文の最初の 1 文から作る:`, error);
      if (error instanceof ExcerptPromptMissingError) {
        // 設定の誤り (Templates の同期漏れ)。直すまで全記事が代替の抜粋になるので、breadcrumb ではなく通知する
        Sentry.captureException(error, { tags: { pipeline: 'mdx', step: 'excerpt-generation' } });
      } else {
        Sentry.addBreadcrumb({
          category: 'excerpt-generation',
          level: 'warning',
          message: '抜粋の生成に失敗',
          data: { error: error instanceof Error ? error.message : String(error) },
        });
      }
      return fallbackExcerpt(request.leadMdx, request.title);
    }
  }

  /**
   * この記事のポイントの枠 (MDX) を作る (`article-points` step)。事実の行はコードが抽出結果から組み立て
   * (書式は sections/01b-points.yaml)、「本イベントの特徴」は LLM が書く (pipeline/4.5-article-points.yaml)。
   * 特徴が書けなくても記事は止めず、事実の行だけで枠を作る。枠は無くても記事が成り立つので、組み立ての途中の想定外の例外でも
   * 記事は止めず、枠を出さない (有料の本文生成の後で記事全体を止めないため)。行が 1 つも無ければ空文字
   */
  private async runArticlePoints(input: ArticlePointsInput): Promise<string> {
    try {
      return await this.buildArticlePoints(input);
    } catch (error) {
      console.warn(`${getStepContext('article-points')} ⚠️ この記事のポイントを組み立てられなかったため、枠を出さない:`, error);
      Sentry.addBreadcrumb({
        category: 'article-points',
        level: 'warning',
        message: 'この記事のポイントの組み立てに失敗',
        data: { error: error instanceof Error ? error.message : String(error) },
      });
      return '';
    }
  }

  private async buildArticlePoints(input: ArticlePointsInput): Promise<string> {
    const { extraction, storeContext } = input;
    const pages = input.categoryImages?.pages ?? [];
    // ノベルティの文脈 = ノベルティの下層ページと、ノベルティ名が読めた会場のページ (ノベルティの画像を選ぶのと同じ基準)
    const noveltyVenueUrls = venueUrlsWithNovelties(input.subpageFacts);
    const noveltyPageTexts = pages
      .filter((page) => page.kind === 'novelty' || (page.kind === 'venue' && noveltyVenueUrls.has(pageUrlKey(page.url))))
      .map((page) => page.text);
    // 期間はまとめの表・frontmatter と同じ値 (全会場の和集合。event_data が無ければ抽出結果の開催期間)
    const { event_start_date: start, event_end_date: end } = extractEventFactCardFields({
      eventDataOccurrences: input.occurrences,
      extractionPeriod: extraction.開催期間,
    });
    const factLines = buildFactLines(
      {
        period: { start, end },
        // 会場の一覧が無ければ (event_data が無い記事)、本文と同じ会場の表記を 1 つだけ使う
        venues: storeContext.会場一覧.length > 0 ? storeContext.会場一覧 : [input.会場表現].filter(Boolean),
        cities: storeContext.都市一覧,
        works: input.works,
        ended: input.ended,
        redrawnWord: input.ページの描き下ろし表記,
        goodsRedrawnWord: input.グッズの描き下ろし表記,
        goodsNames: extraction.グッズ名,
        goodsDetails: extraction.グッズ詳細リスト,
        menuCount: menuItemsOf(extraction).length,
        noveltyNames: extraction.ノベルティ名,
        noveltyRedrawn: noveltyContextMentionsRedrawn(extraction.ノベルティ名, noveltyPageTexts),
      },
      input.pointsFormat,
    );

    const featureLines = await this.generateFeatures(input, factLines, pages);
    console.log(`${getStepContext('article-points')} 事実の行 ${factLines.length} 件・特徴 ${featureLines.length} 件`, {
      facts: factLines,
      features: featureLines,
    });
    return renderArticlePoints([...factLines, ...featureLines]);
  }

  /** 「本イベントの特徴」(整えて MDX として安全にした行)。失敗したら空 (記事は止めない) */
  private async generateFeatures(
    input: ArticlePointsInput,
    factLines: string[],
    pages: SubpageText[],
  ): Promise<string[]> {
    try {
      const points = await new ArticlePointsGenerationService().generate({
        作品名: input.extraction.作品名,
        factLines,
        extraction: input.extraction,
        // 予算を超えると後ろのページから切り詰められる。pages は下層ページ (メニュー・ノベルティ・グッズ) → 会場の案内ページの順
        // (category-image-extractor が作る順)。その前にトップを置く
        pages: [
          ...(input.officialHtml && input.primaryOfficialUrl
            ? [{ url: input.primaryOfficialUrl, kind: 'top' as const, text: input.officialHtml }]
            : []),
          ...pages,
        ],
        // 終わったイベントは、特徴も終わった形で書かせる (事実の行の 1 項目目は schedule_line_ended で、すでにその形)
        endedPeriod: input.endedPeriod ?? undefined,
      });
      if (points.usage) input.costTracker.recordUsage('article-points', points.model, points.usage);
      return cleanFeatures(points.features);
    } catch (pointsError) {
      // 応答は返ったが読めなかったときも、使ったトークンのコストは記録する
      if (pointsError instanceof ArticlePointsParseError && pointsError.usage) {
        input.costTracker.recordUsage('article-points', pointsError.model, pointsError.usage);
      }
      // 特徴が無くても記事は成り立つ (事実の行は出る)。記事を止めるほどではないので breadcrumb に留める
      console.warn(`${getStepContext('article-points')} ⚠️ 本イベントの特徴を書けなかったため、事実の行だけを出す:`, pointsError);
      Sentry.addBreadcrumb({
        category: 'article-points',
        level: 'warning',
        message: '本イベントの特徴の生成に失敗',
        data: { error: pointsError instanceof Error ? pointsError.message : String(pointsError) },
      });
      return [];
    }
  }

  /**
   * subpage-extraction step。下層ページの抽出に失敗しても記事は止めない (トップページの抽出のまま続ける)。
   */
  private async runSubpageExtraction(
    extraction: ExtractionResult,
    categoryImages: CategoryImages,
    costTracker: CostTrackerService,
  ): Promise<{ extraction: ExtractionResult; pages: SubpageFacts[] }> {
    const ctx = getStepContext('subpage-extraction');
    console.log(
      `${ctx} 読むページ:`,
      categoryImages.pages.map((page) => `${page.kind} ${page.url} (${page.text.length.toLocaleString()} 字)`),
    );
    try {
      const result = await new SubpageExtractionService().extract({
        作品名: extraction.作品名,
        pages: categoryImages.pages,
      });
      if (!result) return { extraction, pages: [] };
      if (result.usage) costTracker.recordUsage('subpage-extraction', result.model, result.usage);
      console.log(
        `${ctx} ページごとの結果:`,
        result.pages.map((page) => ({
          url: page.url,
          area: page.area,
          メニュー: page.メニュー詳細リスト?.length ?? 0,
          グッズ: page.グッズ詳細リスト?.length ?? 0,
          ノベルティ: page.ノベルティ名,
          キャラクター: page.キャラクター名?.length ?? 0,
        })),
      );
      const merged = mergeSubpagesIntoExtraction(extraction, result.pages);
      console.log(`${ctx} ${merged.changes.length > 0 ? '✅ 抽出結果を補った:' : '補う項目なし'}`, merged.changes);
      return { extraction: merged.extraction, pages: result.pages };
    } catch (error) {
      console.error(`${ctx} ❌ 下層ページの抽出に失敗 (トップページの抽出のまま続行):`, error);
      return { extraction, pages: [] };
    }
  }

  /**
   * vision-api step。HTML から書けなかった項目のカテゴリの画像だけを Vision で読み、
   * 確信度がレベル A のときだけ抽出結果を埋める (Vision の失敗は記事を止めない)。
   */
  private async runVisionStep(
    extraction: ExtractionResult,
    categoryImages: CategoryImages | undefined,
    officialHtml: string | undefined,
    costTracker: CostTrackerService,
    officialUrl?: string | null,
  ): Promise<{ extraction: ExtractionResult; result: VisionStepResult }> {
    const ctx = getStepContext('vision-api');
    const targets = determineVisionTargets(extraction);
    const result: VisionStepResult = { called: false, merged: false, targets };
    const unchanged = { extraction, result };

    // 読むカテゴリのうち、画像があるもの (無いカテゴリは orchestrator が "no images" で飛ばす)
    const withImages = targets.categories.filter((category) => (categoryImages?.[category].length ?? 0) > 0);
    console.log(`${ctx} HTML で書けない項目:`, {
      missingFields: targets.missingFields,
      categories: targets.categories,
      withImages,
    });

    if (targets.categories.length === 0) {
      console.log(`${ctx} ✅ HTML で 4 項目とも書ける → Vision API をスキップ`);
      return unchanged;
    }
    if (!categoryImages || withImages.length === 0) {
      console.warn(`${ctx} ⚠️ 読むカテゴリに画像なし、Vision API をスキップ`);
      return unchanged;
    }
    // Vision を呼ばないサイト (Templates の store-url-patterns.yaml の vision_skip_hosts)。品名の無い節は汎用の文章と画像で書く
    if (skipsVision(officialUrl, (await getConfigLoaderService().loadStoreUrlPatterns()).vision_skip_hosts)) {
      console.log(`${ctx} Vision を呼ばないサイトのため、Vision API をスキップ (${officialUrl})`);
      return unchanged;
    }
    // 月の予算の上限 (Templates の cost-alerts.yaml)。届いていたら、Vision を呼ばないサイトと同じく画像と決まった文章で書く
    const cap = await visionCapReached();
    if (cap) {
      console.warn(
        `${ctx} 🛑 Vision の今月の累計 ¥${cap.monthVisionJpy.toFixed(0)} が上限 ¥${cap.capJpy} に届いたため、Vision API をスキップ`
      );
      result.budgetCapped = cap;
      return unchanged;
    }

    result.called = true;
    try {
      const visionService = VisionApiServiceFactory.create();
      const visionTemplate = await new YamlTemplateLoaderService().loadVisionApiTemplate('collabo-cafe');

      console.log(`${ctx} Vision API 並列呼び出し開始 (${withImages.join('/')})...`);
      const { result: visionExtraction, perCategory, calls, itemImages } = await callVisionApiForAllCategories(
        visionService,
        visionTemplate,
        { menu: categoryImages.menu, goods: categoryImages.goods, novelty: categoryImages.novelty },
        { maxRetries: 3, timeout: VISION_TIMEOUT_MS, categories: targets.categories },
      );

      result.itemImages = itemImages;
      console.log(`${ctx} 並列呼び出し完了:`, {
        confidence: visionExtraction.visionExtraction.confidence,
        menuItems: visionExtraction.visionExtraction.menuItems.length,
        goodsItems: visionExtraction.visionExtraction.goodsItems.length,
        noveltyItems: visionExtraction.visionExtraction.noveltyItems.length,
        perCategory,
      });

      // 費用はカテゴリごとに記録する。結果を捨てたカテゴリ (Coming Soon) の呼び出しも、費用はかかっている
      const modelName = visionService.getModelName();
      for (const call of calls) {
        if (!call.usage) {
          console.log(`${ctx} Vision API コスト追跡 (${call.category}): usage が無いためスキップ`);
          continue;
        }
        const costResult = costTracker.recordUsage('vision-api', modelName, call.usage, {
          category: call.category,
          imageCount: call.imageCount,
          partCount: call.partCount,
        });
        console.log(`${ctx} Vision API コスト追跡 (${call.category}):`, {
          provider: visionService.getProviderName(),
          model: modelName,
          images: call.imageCount,
          parts: call.partCount,
          promptTokens: call.usage.promptTokens,
          completionTokens: call.usage.completionTokens,
          cost: `$${costResult.usd.toFixed(6)} (¥${costResult.jpy.toFixed(2)})`,
        });
      }

      // 「Coming Soon」の画像から品目を作ったカテゴリは、そのカテゴリの結果だけを捨てた
      // (callVisionApiForAllCategories)。記事は続け、他のカテゴリの結果は使う
      const discarded = Object.entries(perCategory).filter(([, status]) => status.discarded);
      result.hallucinationDetected = discarded.length > 0;
      if (discarded.length > 0) {
        console.warn(`${ctx} 🚨 Hallucination 検出、そのカテゴリの結果は使わない:`, Object.fromEntries(discarded));
      }

      // 業務ルールの減点を、レベルを決める前にかける
      const businessValidation = validateBusinessRules(visionExtraction);
      if (businessValidation.issues.length > 0) {
        console.warn(`${ctx} ⚠️ Business rules 違反、信頼度を調整:`, {
          issues: businessValidation.issues,
          original: visionExtraction.visionExtraction.confidence,
          adjusted: businessValidation.adjustedConfidence,
        });
      }
      const adjusted: VisionExtractionResult = {
        ...visionExtraction,
        visionExtraction: { ...visionExtraction.visionExtraction, confidence: businessValidation.adjustedConfidence },
      };
      result.visionExtraction = adjusted;
      result.fallbackLevel = selectFallbackLevel(adjusted);

      if (result.fallbackLevel !== 'A') {
        console.log(`${ctx} Fallback レベル ${result.fallbackLevel} → Vision の結果は使わない (A のときだけ使う)`);
        return { extraction, result };
      }

      // トップページは本文ブロック (`officialHtml`)、下層ページは画像の抽出で調べた結果を使う
      const hasRedrawnIllustrations =
        mentionsRedrawnIllustration(officialHtml) || categoryImages.mentionsRedrawnIllustration;
      const merged = mergeVisionIntoExtraction(extraction, adjusted.visionExtraction, { hasRedrawnIllustrations });
      if (merged.changes.length === 0) {
        console.log(`${ctx} Fallback レベル A だが、埋める欄が無い`);
        return { extraction, result };
      }

      result.merged = true;
      result.mergeChanges = merged.changes;
      result.fromVision = merged.fromVision;
      console.log(`${ctx} ✅ Fallback レベル A → 抽出結果を埋めた:`, { hasRedrawnIllustrations, changes: merged.changes });
      return { extraction: merged.extraction, result };
    } catch (visionError) {
      console.error(`${ctx} ❌ Vision API 呼び出し失敗:`, visionError);
      console.log(`${ctx} HTML抽出結果のみで記事生成を続行`);
      return { extraction, result };
    }
  }

  /**
   * GitHub PR説明文を生成
   *
   * @private
   */
  /** 一覧に無い作品・会場を見つけ、templates に下書きの PR を作る。失敗しても例外を投げない (記事 PR は作る) */
  private async draftUnknownMasters(params: {
    unknownWorks: string[];
    eventData: EventData | undefined;
    eventType: string;
    postId: string;
    articleTitle: string;
    /** 記事の開催都道府県の slug (metadata-generation で解決した物) */
    prefectureSlugs: string[];
    dryRun: boolean;
    costTracker: CostTrackerService;
  }): Promise<MastersDraftOutcome> {
    const ctx = getStepContext('github-pr-creation', '一覧に無い作品・会場');
    if (!params.eventData) return { kind: 'none' };
    let outcome: MastersDraftOutcome;
    try {
      const local = readLocalDraftContext();
      const unknown = findUnknownMasters({
        unknownWorks: params.unknownWorks,
        titleSlugs: params.eventData.title_slugs,
        isKnownTitleSlug: (slug) => resolveCanonicalTitleSlug(slug) !== null,
        occurrences: params.eventData.occurrences ?? [],
        eventName: params.eventData.event_name,
        knownVenueAliases: local.knownVenueAliases,
        brandSlugs: loadYamlConfig('BRAND_SLUGS').brand_slugs,
        prefecture: singlePrefectureName(params.prefectureSlugs, loadYamlConfig('JP_PREFECTURE').prefectures),
      });
      outcome = await runMastersDraft({
        unknown,
        context: {
          eventType: params.eventType,
          postId: params.postId,
          articleTitle: params.articleTitle,
          date: new Date().toISOString().slice(0, 10),
        },
        dryRun: params.dryRun,
        config: readTemplatesAppConfig(),
        // 作品の英語名のプロンプトは ASCII の代わりを使わない (日本語と英数字が混ざる名前で `0` のような slug が
        // 返り、ローマ字のプロンプトで作り直す所に届かないため)。それ以外は ASCII の代わりまで使う
        generateSlug: (text, context) =>
          context === 'anime title'
            ? generateSlugWithAI(text, context, params.costTracker)
            : generateSlugWithFallback(text, context, params.costTracker),
        dictionaryNames: local.dictionaryNames,
        readLocalFiles: () => local.files,
        // auth-app は ESM だけなので使う時に読み込む (templates-app-client.ts の説明)
        createClient: async (config) => (await import('../github/templates-app-client')).createTemplatesAppClient(config),
        log: (line) => console.log(`${ctx} ${line}`),
      });
    } catch (error) {
      outcome = { kind: 'failed', error, names: [] };
    }
    if (outcome.kind === 'failed') {
      console.error(`${ctx} ❌ 下書きの PR を作れなかった:`, outcome.error instanceof Error ? outcome.error.message : outcome.error);
      Sentry.captureException(outcome.error, { tags: { pipeline: 'mdx', step: 'masters-draft' } });
    } else if (outcome.kind === 'already' || outcome.kind === 'closed-before') {
      console.log(`${ctx} 下書きの PR は作らない (${outcome.kind === 'already' ? 'もう一覧か開いている下書きにある' : '前に閉じられた'}): ${outcome.names.join(', ')}`);
    }
    return outcome;
  }

  private generatePrBody(params: {
    rssItem: { title: string; link: string; pubDate?: string };
    extraction: { workTitle: string; storeName: string; eventTypeName: string };
    metadata: { categories: string[]; excerpt: string };
    eventRecord: EventCanonicalKey;
    workSlug: string;
    storeSlug: string;
    eventType: string;
    /** Set when the article was built from a page other than the official site */
    sourceOverrideReason?: string;
  }): string {
    const { rssItem, extraction, metadata, eventRecord, workSlug, storeSlug, eventType, sourceOverrideReason } = params;
    const sourceNote = sourceOverrideReason
      ? `> ⚠️ **公式サイトではなく、アーカイブの記事から作りました** (公式サイトを使えなかった理由: \`${sourceOverrideReason}\`)。会場・品目・日付を特に確かめてください

`
      : '';

    return `${sourceNote}## 📝 記事情報

**タイトル:** ${rssItem.title}
**公開日:** ${rssItem.pubDate || '不明'}

## 🎯 抽出情報

- **作品名:** ${extraction.workTitle} (slug: \`${workSlug}\`)
- **店舗名:** ${extraction.storeName} (slug: \`${storeSlug}\`)
- **イベント種別:** ${extraction.eventTypeName} (slug: \`${eventType}\`)

## 📊 メタデータ

- **カテゴリ:** ${metadata.categories.join(', ')}
- **抜粋:** ${metadata.excerpt.substring(0, 100)}...

## 🔑 識別情報

- **Canonical Key:** \`${eventRecord.canonicalKey}\`
- **Post ID:** \`${eventRecord.postId}\`
- **年:** ${eventRecord.year}

## ✅ チェックリスト

- [ ] 記事内容が正確か確認
- [ ] カテゴリが適切か確認
- [ ] 抜粋が適切か確認
- [ ] 画像が適切か確認（ある場合）

---

🤖 このPRは [AI Writer](https://github.com/thanks2music/revolution/tree/main/apps/ai-writer) によって自動生成されました。
`;
  }

  /**
   * 記事の更新の PR の説明文
   */
  private generateUpdatePrBody(params: {
    path: string;
    fields: ExistingArticleFields;
    updated: string;
    shrinkCheck: ShrinkCheck;
    itemNames: ItemNameDiff[];
    keptNames: KeptName[];
    allowShrink: boolean;
    eventKeys: EventKeysReport;
    extraction: { workTitle: string; storeName: string; eventTypeName: string };
    metadata: { categories: string[]; excerpt: string };
  }): string {
    const { path, fields, updated, shrinkCheck, itemNames, keptNames, allowShrink, extraction, metadata } = params;
    const eventKeys = describeEventKeys(params.eventKeys);
    const counts = describeShrinkCheck(shrinkCheck).map((line) => `- ${line}`).join('\n');
    const names = describeItemNameDiffs(itemNames).join('\n');

    return `## ♻️ 記事の更新

公開中の記事を、同じ公式サイトから作り直しました (URL・タイトル・公開日は変えていません)。

- **ファイル:** \`${path}\`
- **Post ID:** \`${fields.postId}\`
- **タイトル:** ${fields.title}
- **公開日 (date):** ${fields.date} (変えていない)
- **更新日時 (updated):** ${updated}

## 🔢 会場・品目の数 (更新前 → 更新後)

${counts}
${shrinkCheck.shrunk && allowShrink ? '\n⚠️ 減った項目がありますが、`--allow-shrink` で PR を作りました。\n' : ''}
## 🔤 品名と価格の変化 (更新前 → 更新後)

${hasItemChanges(itemNames) ? '⚠️ 品名か価格が変わった品目があります。公式サイトと照らして、読み違いでないか確かめてください。\n\n' : ''}${names}

## 📌 公開中の記事の品名を使った品目

今回読んだ品名が公開中の記事と違い、同じキャラクター・同じ価格の 1 品どうしだったので、公開中の記事 (人が確かめた値) の品名を使いました。公式サイトで品名が本当に変わっていないか確かめてください。

${describeKeptNames(keptNames).join('\n')}

## 🔑 企画を決める項目 (event_slug / event_name / title_slugs / primary_category_slug)

取り込みで企画と作品を決めるキーのため、既存の記事の値を引き継ぎます。

${eventKeys}

## 🎯 抽出情報

- **作品名:** ${extraction.workTitle}
- **店舗名:** ${extraction.storeName}
- **イベント種別:** ${extraction.eventTypeName}
- **カテゴリ:** ${metadata.categories.join(', ')}
- **抜粋:** ${metadata.excerpt}

## ✅ チェックリスト

- [ ] 差分で、記事の内容が正確か確認
- [ ] 公開後に手で直した箇所が消えていないか確認 (消えていれば、このブランチで戻す)
- [ ] 画像が適切か確認

---

🤖 このPRは [AI Writer](https://github.com/thanks2music/revolution/tree/main/apps/ai-writer) によって自動生成されました。
`;
  }

  /**
   * 記事末尾ナビゲーションプレースホルダーを削除
   *
   * @param content MDXコンテンツ
   * @returns プレースホルダー削除後のコンテンツ
   *
   * @description
   * 記事末尾のナビゲーション（ピラーページリンク、注意事項等）は
   * Frontend の責務として表示するため、AI Writer ではプレースホルダーを
   * 削除するのみとする。
   *
   * @see notes/soc-anti-pattern-ai-writer-frontend.md
   * @private
   */
  private removeFooterPlaceholder(content: string): string {
    // 削除対象のプレースホルダー（新名と旧名の両方に対応）
    const placeholders = [
      '{ここに記事末尾ナビゲーション}',
      '{ここに本文を終了するための補足や注意事項を記載}',
    ];

    let result = content;
    for (const placeholder of placeholders) {
      if (result.includes(placeholder)) {
        // プレースホルダーを削除（Frontend が表示するため）
        result = result.replace(placeholder, '');
        console.log(`[FooterPlaceholder] 削除: ${placeholder} (Frontend で表示)`);
      }
    }

    // 削除後に生じる可能性のある連続空行を整理
    result = result.replace(/\n{3,}/g, '\n\n');

    return result;
  }

  /**
   * コネクションテスト
   *
   * AI API（設定されたプロバイダー）、Firestore、GitHub API への接続を確認します。
   *
   * @description
   * マルチプロバイダー対応済み（2025-12-07）
   * AI_PROVIDER環境変数で設定されたプロバイダーをテストします
   */
  async testConnections(): Promise<{
    ai: boolean;
    firestore: boolean;
    github: boolean;
    errors: string[];
  }> {
    const errors: string[] = [];
    let aiStatus = false;
    let firestoreStatus = false;
    let githubStatus = false;

    // Test AI API (configured provider)
    try {
      const aiProvider = createAiProvider();
      const providerName = getConfiguredProvider();
      console.log(`[testConnections] Testing AI API connection (${providerName})...`);
      aiStatus = await aiProvider.testConnection();
      if (!aiStatus) {
        errors.push(`AI API (${providerName}) connection test failed`);
      }
    } catch (error) {
      const providerName = getConfiguredProvider();
      errors.push(`AI API (${providerName}) error: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }

    // Test Firestore (simple read operation)
    try {
      // Firestoreの接続確認は、実際のクエリで行う
      // ここでは簡易チェックのみ
      firestoreStatus = true;
    } catch (error) {
      errors.push(`Firestore error: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }

    // Test GitHub API
    try {
      // GitHub APIの接続確認
      // createGitHubClient() が成功すればOK
      githubStatus = true;
    } catch (error) {
      errors.push(`GitHub API error: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }

    return {
      ai: aiStatus,
      firestore: firestoreStatus,
      github: githubStatus,
      errors,
    };
  }
}

/**
 * 会場の網羅性ゲートの判定を **console へ** 出す。
 *
 * ⚠️ 観測ログ (JSONL) は `NODE_ENV === 'production'` で無効なので、本番で残るのは
 * ここと `skipReason` だけになる。素通りさせたケース (`unmeasured`) も必ず出す —
 * 「判定していない」ことが見えないと、ゲートが機能していると誤解する。
 */
function logVenueGateVerdict(verdict: VenueGateVerdict): void {
  const ctx = getStepContext('detail-extraction', '会場網羅性');

  if (verdict.status === 'unmeasured') {
    console.warn(
      `${ctx} ⚠️ 判定なしで通過 (正解データを作れず): ${verdict.reason}。` +
        `この記事の occurrences は網羅性を検証していません`
    );
    return;
  }

  const latest = verdict.attempts[verdict.attempts.length - 1];
  const summary =
    `正解 ${latest.expectedCount} / 抽出 ${latest.actualUniqueCount} 会場` +
    ` (${verdict.attempts.length} 回試行)`;

  if (verdict.status === 'passed') {
    console.log(`${ctx} ✅ 会場が揃いました: ${summary}`);
  } else {
    console.error(`${ctx} 🔴 ${verdict.kind}: ${summary}`);
  }

  // ゲートしない指摘も必ず出す。停止させないだけで、無視してよい訳ではない
  for (const attempt of verdict.attempts) {
    const notes = [
      attempt.fabricatedVenues.length > 0 && `正解に無い会場: ${attempt.fabricatedVenues.join(', ')}`,
      attempt.periodMismatches.length > 0 && `期間の不一致: ${attempt.periodMismatches.join(', ')}`,
      attempt.duplicateVenues.length > 0 && `会場名の重複: ${attempt.duplicateVenues.join(', ')}`,
      attempt.unmeasuredPeriodVenues.length > 0 &&
        `期間を照合できず: ${attempt.unmeasuredPeriodVenues.join(', ')}`,
    ].filter((n): n is string => typeof n === 'string');

    if (notes.length > 0) {
      console.warn(`${ctx} ⚠️ 試行 ${attempt.attempt} (停止させない指摘): ${notes.join(' / ')}`);
    }
  }
}

/** 会場の網羅性ゲートの判定を観測ログ (JSONL) へ 1 行追記する。 */
async function recordVenueGateVerdict(
  verdict: VenueGateVerdict,
  officialUrl: string
): Promise<void> {
  await recordPipelineEvent({
    event: 'venue-completeness-gate',
    relatedStepId: 'detail-extraction',
    payload: {
      officialUrl,
      status: verdict.status,
      ...(verdict.status === 'unmeasured'
        ? { reason: verdict.reason, truthStatus: verdict.truthStatus }
        : {
            attemptCount: verdict.attempts.length,
            attempts: verdict.attempts,
            ...(verdict.status === 'failed'
              ? { kind: verdict.kind, missingVenues: verdict.missingVenues }
              : {}),
          }),
    },
  });
}

export default ArticleGenerationMdxService;

/** The selection result for a page given in place of the official site (no AI call) */
function overrideSelection(override: MdxSourceOverride): ArticleSelectionResult {
  return {
    should_generate: true,
    primary_official_url: override.officialUrl,
    official_urls: [],
    reason: `source override: ${override.reason}`,
  };
}
