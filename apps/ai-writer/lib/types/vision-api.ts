/**
 * Vision API Integration Type Definitions
 *
 * Types for Vision API YAML template (1.5-vision-extraction.yaml) and the
 * extracted result. Item / metadata / result types are re-exported from
 * `@revolution/schemas/vision-api-extraction` (Zod source of truth).
 */

/**
 * Categories the Vision API can extract from collabo café images.
 * Used by the YAML prompt resolver, multi-category orchestrator, and merger.
 */
export type VisionExtractionCategory = 'menu' | 'goods' | 'novelty';

/**
 * Vision API YAML Template Structure
 *
 * @description
 * Represents the complete structure of 1.5-vision-extraction.yaml
 */
export interface VisionApiTemplate {
  /** Template metadata */
  version: string;
  name: string;
  description: string;

  /** Metadata for pipeline integration */
  metadata: {
    phase: string;
    order: number;
    requires: string[];
    outputs: string[];
  };

  /** Conditional trigger logic */
  conditions: {
    trigger: {
      description: string;
      logic: string;
    };
  };

  /**
   * 各画像の前に置く見出しの書式 (`{{番号}}` を画像の番号 1, 2, … に置き換える)。Vision は品目を読んだ画像を
   * この番号で答える (`metadata.imagesWithItems`)。無いと見出しを置かず、どの画像から読んだかも分からない
   * (その時は、振り分けていない本文の画像をどの節にも並べない)
   */
  image_label?: string;

  /** AI prompts for each category */
  prompts: {
    menu_extraction: VisionPrompt;
    goods_extraction: VisionPrompt;
    novelty_extraction: VisionPrompt;
  };

  /** Output schema definition */
  output_schema: VisionOutputSchema;

  /** Fallback strategy (Level A/B/C) */
  fallback: VisionFallbackStrategy;

  /** Business rules for validation */
  business_rules: VisionBusinessRules;

  /** Pipeline integration steps */
  pipeline_integration: VisionPipelineIntegration;

  /** Error handling configuration */
  error_handling: VisionErrorHandling;

  /** Monitoring configuration */
  monitoring: VisionMonitoring;
}

/**
 * Vision API Prompt Structure
 */
export interface VisionPrompt {
  /** Prompt description */
  description: string;

  /** Prompt content (sent to Vision API) */
  content: string;

  /** Expected response structure */
  response_schema?: string;
}

/**
 * Vision API Output Schema
 */
export interface VisionOutputSchema {
  type: 'object';
  required: string[];
  properties: {
    visionExtraction: {
      type: 'object';
      required: string[];
      properties: {
        confidence: {
          type: 'number';
          minimum: number;
          maximum: number;
          description: string;
        };
        provider: {
          type: 'string';
          enum: ['openai', 'anthropic'];
          description: string;
        };
        timestamp: {
          type: 'string';
          format: 'date-time';
          description: string;
        };
        menuItems: {
          type: 'array';
          items: {
            type: 'object';
            properties: Record<string, unknown>;
          };
        };
        goodsItems: {
          type: 'array';
          items: {
            type: 'object';
            properties: Record<string, unknown>;
          };
        };
        noveltyItems: {
          type: 'array';
          items: {
            type: 'object';
            properties: Record<string, unknown>;
          };
        };
        metadata?: {
          type: 'object';
          properties: {
            hasComingSoonNotice?: {
              type: 'boolean';
              description: string;
            };
            totalImagesAnalyzed?: {
              type: 'number';
              description: string;
            };
          };
        };
      };
    };
  };
}

/**
 * Vision API typed contract.
 *
 * `MenuItem`, `GoodsItem`, `NoveltyItem`, and `VisionExtractionResult` are
 * sourced from `@revolution/schemas/vision-api-extraction` (zod SoT, aligned
 * with Templates v1.2 `1.5-vision-extraction.yaml`).
 *
 * Provider-internal types (`IVisionApiService`, `VisionApiCallOptions`)
 * remain defined locally per SoC: `shared/schemas` holds boundary contracts
 * only.
 *
 * The two-step `import type` + `export type` form is required so that types
 * referenced later in this same file (e.g. `IVisionApiService` →
 * `VisionExtractionResult`) resolve locally while still being re-exported.
 */
import type {
  MenuItem,
  GoodsItem,
  NoveltyItem,
  VisionExtractionResult,
} from '@revolution/schemas/vision-api-extraction';

export type { MenuItem, GoodsItem, NoveltyItem, VisionExtractionResult };

/**
 * Fallback Strategy (Level A/B/C)
 */
export interface VisionFallbackStrategy {
  level_a: FallbackLevel;
  level_b: FallbackLevel;
  level_c: FallbackLevel;
}

/**
 * Fallback Level Definition
 */
export interface FallbackLevel {
  /** Trigger conditions (array of string conditions) */
  trigger: string[];

  /** Template to use when triggered */
  template: string;

  /** Optional description */
  description?: string;
}

/**
 * Business Rules for Validation
 */
export interface VisionBusinessRules {
  price_validation: {
    menu: {
      min: number;
      max: number;
      description: string;
    };
    goods: {
      min: number;
      max: number;
      description: string;
    };
  };

  variant_count_validation: {
    goods: {
      max: number;
      description: string;
    };
    novelty: {
      max: number;
      description: string;
    };
  };

  category_classification: {
    menu_keywords: string[];
    goods_keywords: string[];
    novelty_keywords: string[];
  };
}

/**
 * Pipeline Integration Steps
 */
export interface VisionPipelineIntegration {
  step_1: PipelineStep;
  step_2: PipelineStep;
  step_3: PipelineStep;
  step_4: PipelineStep;
  step_5: PipelineStep;
}

/**
 * Pipeline Step Definition
 */
export interface PipelineStep {
  name: string;
  description: string;
  implementation?: string;
}

/**
 * Error Handling Configuration
 */
export interface VisionErrorHandling {
  vision_api_failure: ErrorAction;
  hallucination_detected: ErrorAction;
  invalid_json_response: ErrorAction;
  rate_limit_exceeded: ErrorAction;
}

/**
 * Error Action Definition
 */
export interface ErrorAction {
  action: string;
  description?: string;
}

/**
 * Monitoring Configuration
 */
export interface VisionMonitoring {
  metrics: MonitoringMetric[];
}

/**
 * Monitoring Metric Definition
 */
export interface MonitoringMetric {
  name: string;
  threshold: string;
  description: string;
}

/**
 * Fallback Level Type
 */
export type FallbackLevelType = 'A' | 'B' | 'C';

/**
 * Hallucination Detection Result
 */
export interface HallucinationDetectionResult {
  /** Whether hallucination was detected */
  detected: boolean;

  /** Hallucination type (if detected) */
  type?: 'coming_soon_fabrication';

  /** Detection reason */
  reason?: string;

  /** Confidence score that triggered detection */
  confidence?: number;
}

/**
 * Vision API Provider Type
 *
 * @description
 * Supported Vision API providers for dual-provider architecture.
 * Identified by vendor name (not LLM product name), matching
 * `AiProviderType` in `lib/ai/providers/ai-provider.interface.ts`.
 */
export type VisionProvider = 'openai' | 'anthropic' | 'google';

/**
 * Vision API Configuration
 *
 * @description
 * Configuration options for Vision API service initialization.
 * Used by VisionApiServiceFactory to create provider-specific implementations.
 */
export interface VisionApiConfig {
  /** Provider to use (openai / anthropic / google) */
  provider: VisionProvider;

  /** API key for openai / google (optional, defaults to environment variable). Anthropic ignores it: see lib/ai/anthropic-client.ts */
  apiKey?: string;

  /** Model name override (optional, defaults to provider-specific default) */
  model?: string;

  /** Detail level for OpenAI (optional, defaults to 'high') */
  detail?: 'low' | 'high' | 'auto';

  /** Max tokens (optional, defaults to 4096) */
  maxTokens?: number;

  /** Temperature (optional, defaults to 0.1) */
  temperature?: number;
}

/**
 * Token Calculation Result
 *
 * @description
 * Result of token calculation for Vision API calls.
 * Provides detailed breakdown and cost estimation.
 */
export interface TokenCalculationResult {
  /** Provider used for calculation */
  provider: VisionProvider;

  /** Total tokens consumed */
  totalTokens: number;

  /** Token calculation breakdown */
  breakdown: {
    /** Image tokens */
    imageTokens: number;

    /** Prompt tokens */
    promptTokens: number;

    /** Completion tokens (if available) */
    completionTokens?: number;
  };

  /** Cost estimation in USD */
  estimatedCost: number;
}

/**
 * Vision API Service Interface
 *
 * @description
 * Abstract interface for Vision API service implementations.
 * Both OpenAI and Claude implementations must conform to this interface.
 *
 * @example
 * ```typescript
 * const service: IVisionApiService = VisionApiServiceFactory.create('openai');
 * const images = await prepareVisionImages(['https://example.com/menu.jpg']);
 * const result = await service.extractFromImages({
 *   images,
 *   prompt: 'Extract menu items',
 *   category: 'menu'
 * });
 * ```
 */
export interface IVisionApiService {
  /**
   * Extract menu/goods/novelty information from images
   *
   * @param options - Vision API call options
   * @returns Extraction result with menu/goods/novelty items
   */
  extractFromImages(options: VisionApiCallOptions): Promise<VisionExtractionResult>;

  /**
   * Get provider name
   *
   * @returns Provider name ('openai' or 'anthropic')
   */
  getProviderName(): VisionProvider;

  /**
   * Get the underlying model identifier used for the API call.
   * Callers (e.g. cost trackers) should use this instead of hardcoding
   * model names per provider to avoid silent drift when the service
   * upgrades its default model.
   *
   * @returns Model identifier (e.g. 'gpt-5.4-mini', 'claude-sonnet-5-5')
   */
  getModelName(): string;

  /**
   * Calculate tokens for image analysis
   *
   * @param imageUrls - Array of image URLs to analyze
   * @returns Token calculation result with cost estimation
   */
  calculateTokens(imageUrls: string[]): Promise<TokenCalculationResult>;
}

/** Vision に渡す 1 枚 (縦に長い画像を分割したものは 1 片)。`prepareVisionImages` が作る */
export interface VisionImage {
  /** 元の画像の URL。分割したものは `#slice=2/10` を付ける (ログ用) */
  source: string;
  /** 元の画像の URL (分割した片も、分割の前の画像の URL) */
  url: string;
  /**
   * 画像の前に置く見出し (例: 「画像3」)。Vision が品目を読んだ画像を番号で答えるために使う。
   * 文言は Templates の `image_label` (`multi-category-vision.service.ts` が付ける)。無ければ見出しを置かない
   */
  label?: string;
  /** base64 */
  data: string;
  /** `prepareVisionImages` は JPEG に再エンコードする */
  mimeType: 'image/jpeg';
}

/**
 * Vision API Call Options (Extended)
 *
 * @description
 * Extended options for Vision API calls with provider-specific parameters.
 */
export interface VisionApiCallOptions {
  /**
   * 読む画像。`prepareVisionImages` で取得・分割・縮小したもの (3 社とも base64 で同じ画像を受け取る)
   */
  images: VisionImage[];

  /** Prompt for extraction */
  prompt: string;

  /** Category being extracted (menu, goods, novelty) */
  category: VisionExtractionCategory;

  /** Maximum retry attempts (default: 3) */
  maxRetries?: number;

  /** Timeout in milliseconds (default: 30000) */
  timeout?: number;

  /** Provider override (optional, defaults to config) */
  provider?: VisionProvider;

  /** Detail level for OpenAI (optional, defaults to 'high') */
  detail?: 'low' | 'high' | 'auto';
}
