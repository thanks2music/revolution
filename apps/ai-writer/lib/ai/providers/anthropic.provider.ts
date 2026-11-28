/**
 * Anthropic AI Provider Implementation
 *
 * Purpose:
 *   - Implement AiProvider interface using Anthropic Claude API
 *   - Enable provider switching through Strategy pattern
 *   - Support unified multi-provider architecture
 *
 * @module lib/ai/providers/anthropic.provider
 */

import type { Anthropic } from '@anthropic-ai/sdk';
import { ClaudeAPIService } from '../../services/claude-api.service';
import { CLAUDE_THINKING_SETTINGS, DEFAULT_CLAUDE_MODEL, claudeMaxTokens } from '../../config/claude-models';
import { createAnthropicClient } from '../anthropic-client';
import { buildClaudeOutputConfig } from '../claude-output-format';
import { RssExtractionResponseSchema } from '@revolution/schemas/rss-extraction-response';
import { zodToOpenAiSchema } from '../../utils/zod-to-openai-schema';
import { ClaudeIncompleteResponseError, readClaudeText } from '../claude-response';
import type {
  AiProvider,
  ArticleGenerationRequest,
  GeneratedArticle,
  RssExtractionInput,
  RssExtractionResult,
  SendMessageOptions,
  SendMessageResult,
} from './ai-provider.interface';
import { recordAiCall } from '@/lib/ai/observability/ai-call-recorder';

/** RSS の抽出の応答の形。Claude には structured outputs のスキーマとして渡す */
const RSS_EXTRACTION_RESPONSE_SCHEMA = zodToOpenAiSchema(
  RssExtractionResponseSchema,
  'RssExtractionResponse'
);

/**
 * Anthropic Claude Provider
 *
 * @description
 * Wraps the existing ClaudeAPIService to implement the AiProvider interface.
 * This allows seamless integration with the provider factory pattern while
 * maintaining compatibility with existing Claude-specific functionality.
 *
 * @example
 * ```typescript
 * const provider = new AnthropicProvider();
 * const article = await provider.generateArticle({
 *   title: "Sample Article",
 *   sourceContent: "Content here...",
 * });
 * ```
 */
export class AnthropicProvider implements AiProvider {
  private claudeService: ClaudeAPIService;
  private client: Anthropic;
  private modelName: string;

  /**
   * Initialize Anthropic Provider
   *
   * 認証は `createAnthropicClient` が決める (Cloud Run は ID フェデレーション、ローカルは
   * `ant auth login` のプロファイルか `AI_WRITER_ANTHROPIC_API_KEY`)。引数で API キーは受け取らない。
   *
   * @param modelName - Optional model override (defaults to DEFAULT_CLAUDE_MODEL)
   * @param client - テスト用の差し替え。既定は `createAnthropicClient()`
   */
  constructor(modelName: string = DEFAULT_CLAUDE_MODEL, client: Anthropic = createAnthropicClient()) {
    this.client = client;
    this.modelName = modelName;
    // slug / 抜粋なども同じクライアントとモデルで呼ぶ (AI_MODEL の上書きを揃える)
    this.claudeService = new ClaudeAPIService(this.client, modelName);

    console.log(`🤖 Anthropic Provider initialized with model: ${modelName}`);
  }

  /**
   * Generate an article based on source content or topic
   *
   * @param request - Article generation request
   * @returns Generated article with metadata
   */
  async generateArticle(request: ArticleGenerationRequest): Promise<GeneratedArticle> {
    return await this.claudeService.generateArticle(request);
  }

  /**
   * Generate URL-friendly slug from text (typically Japanese)
   *
   * @param title - Text to convert to slug (e.g., "作品名")
   * @param context - Optional context hint (e.g., "anime title")
   * @returns URL-friendly slug (e.g., "sample-work")
   */
  async generateSlug(title: string, context?: string): Promise<string> {
    // ClaudeAPIService.generateSlug doesn't use context parameter
    // Future enhancement: pass context to Claude prompt for better results
    return await this.claudeService.generateSlug(title);
  }

  /**
   * Extract work/store/event information from RSS text
   *
   * @param input - RSS text to extract from
   * @returns Extracted information with confidence score
   */
  async extractFromRss(input: RssExtractionInput): Promise<RssExtractionResult> {
    console.log(`🤖 Using AI Provider: Anthropic Claude (${this.modelName})`);

    const prompt = `あなたはアニメコラボイベントの情報抽出エキスパートです。

以下のRSS記事から、以下の3つの情報を抽出してください：

1. **作品名 (workTitle)**: コラボレーション対象のアニメ・マンガ作品名
2. **店舗名 (storeName)**: コラボを実施する店舗・ブランド名
3. **イベントタイプ (eventTypeName)**: イベントの種類（例: "コラボカフェ", "グッズ販売", "ポップアップストア"）

## RSS記事

**タイトル**: ${input.title}

**本文**:
${input.content}

${input.link ? `**URL**: ${input.link}` : ''}

## 抽出ルール

- 作品名は正式名称を使用（略称ではなく完全な名前）
- 店舗名はブランド名を含む正式名称を使用
- イベントタイプは「コラボカフェ」「ポップアップストア」「グッズ販売」などの一般的なカテゴリ名
- 情報が明示的に記載されていない場合は、文脈から推測してください
- 複数の作品がある場合は、最も重要な作品を選択してください

## 出力形式

以下のJSON形式で出力してください：

\`\`\`json
{
  "workTitle": "作品名",
  "storeName": "店舗名",
  "eventTypeName": "イベントタイプ"
}
\`\`\`

JSON以外の説明文は出力しないでください。`;

    // ★ `extractFromRss` は `sendMessage` を経由しない独自実装のため、記録も個別に要る
    //   (openai.provider.ts の同メソッドと同じ理由)。
    const startedAt = Date.now();

    try {
      const response = await this.client.messages.create({
        model: this.modelName,
        max_tokens: claudeMaxTokens(1024),
        ...CLAUDE_THINKING_SETTINGS,
        output_config: buildClaudeOutputConfig(
          CLAUDE_THINKING_SETTINGS.output_config,
          RSS_EXTRACTION_RESPONSE_SCHEMA.schema,
          'rss-extraction'
        ),
        messages: [{ role: 'user', content: prompt }],
      });

      const text = readClaudeText(response, 'rss-extraction');

      const usage = response.usage
        ? {
            promptTokens: response.usage.input_tokens,
            completionTokens: response.usage.output_tokens,
            totalTokens: response.usage.input_tokens + response.usage.output_tokens,
          }
        : undefined;

      await recordAiCall({
        stepId: 'rss-extraction',
        provider: 'anthropic',
        requestedModel: this.modelName,
        resolvedModel: response.model,
        systemFingerprint: null,
        finishReason: response.stop_reason ?? undefined,
        latencyMs: Date.now() - startedAt,
        requestId: response.id,
        prompt,
        responseText: text,
        usage,
      });

      const result = this.parseRssExtractionResponse(text);

      // usage をコスト追跡用に追加
      return { ...result, usage };
    } catch (error) {
      console.error('Anthropic RSS extraction error:', error);

      await recordAiCall({
        stepId: 'rss-extraction',
        provider: 'anthropic',
        requestedModel: this.modelName,
        latencyMs: Date.now() - startedAt,
        prompt,
        error: error instanceof Error ? error.message : String(error),
      });

      // 拒否と切り詰めは型を保ったまま投げる (Gemini の provider と同じ。リトライ可否の判断に使う)
      if (error instanceof ClaudeIncompleteResponseError) throw error;
      throw new Error(
        `Failed to extract RSS information: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  /**
   * Parse RSS extraction response from Claude API
   */
  private parseRssExtractionResponse(responseText: string): RssExtractionResult {
    // Extract JSON from markdown code block if present
    const jsonMatch = responseText.match(/```json\s*\n([\s\S]*?)\n```/);
    const jsonText = jsonMatch ? jsonMatch[1] : responseText;

    try {
      const parsed = JSON.parse(jsonText.trim());

      if (!parsed.workTitle || !parsed.storeName || !parsed.eventTypeName) {
        throw new Error('Missing required fields in extraction response');
      }

      // Calculate confidence score (simple heuristic)
      const avgLength =
        (parsed.workTitle.length + parsed.storeName.length + parsed.eventTypeName.length) / 3;
      const confidence = Math.min(0.6 + 0.4 * (avgLength / 20), 1.0);

      return {
        workTitle: parsed.workTitle.trim(),
        storeName: parsed.storeName.trim(),
        eventTypeName: parsed.eventTypeName.trim(),
        model: this.modelName,
        confidence,
      };
    } catch (error) {
      throw new Error(
        `Failed to parse extraction response: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Generate article excerpt/summary
   *
   * @param content - Article content
   * @param maxLength - Maximum length of excerpt (default: 150)
   * @returns Generated excerpt
   */
  async generateExcerpt(content: string, maxLength: number = 150): Promise<string> {
    return await this.claudeService.generateExcerpt(content, maxLength);
  }

  /**
   * Test connection to Anthropic Claude API
   *
   * @returns True if connection successful
   */
  async testConnection(): Promise<boolean> {
    return await this.claudeService.testConnection();
  }

  /**
   * Send a generic message to Claude API
   *
   * @description
   * Generic method for sending prompts to Claude.
   * Service layer handles prompt construction and response parsing.
   *
   * @param prompt - The prompt to send
   * @param options - Optional configuration
   * @returns Response with content and metadata
   */
  async sendMessage(prompt: string, options?: SendMessageOptions): Promise<SendMessageResult> {
    console.log(`🤖 Using AI Provider: Anthropic Claude (${this.modelName})`);

    const stepId = options?.stepId ?? 'unknown';
    const startedAt = Date.now();

    try {
      const messages: Anthropic.MessageParam[] = [{ role: 'user', content: prompt }];

      // `options.temperature` は送らない (CLAUDE_THINKING_SETTINGS の JSDoc)。
      // `responseSchema` があれば structured outputs で答えの形を縛る。Claude には「スキーマなしの
      // JSON モード」が無いので、`responseFormat: 'json'` だけの呼び出しは縛れない
      const response = await this.client.messages.create({
        model: this.modelName,
        max_tokens: claudeMaxTokens(options?.maxTokens ?? 2048),
        ...CLAUDE_THINKING_SETTINGS,
        output_config: buildClaudeOutputConfig(
          {
            ...CLAUDE_THINKING_SETTINGS.output_config,
            effort: options?.claudeEffort ?? CLAUDE_THINKING_SETTINGS.output_config.effort,
          },
          options?.responseSchema?.schema,
          stepId
        ),
        system: options?.systemPrompt,
        messages,
      });

      const text = readClaudeText(response, stepId);

      const latencyMs = Date.now() - startedAt;
      const usage = {
        promptTokens: response.usage.input_tokens,
        completionTokens: response.usage.output_tokens,
        totalTokens: response.usage.input_tokens + response.usage.output_tokens,
      };

      await recordAiCall({
        stepId,
        context: options?.recordContext,
        provider: 'anthropic',
        requestedModel: this.modelName,
        resolvedModel: response.model,
        // Anthropic に `system_fingerprint` 相当の概念はない。値を持たないことを
        // null で明示しておかないと、比較ツール側で「未記録」と「非対応」を
        // 区別できない。
        systemFingerprint: null,
        finishReason: response.stop_reason ?? undefined,
        latencyMs,
        requestId: response.id,
        prompt,
        responseText: text,
        usage,
      });

      return {
        content: text,
        model: this.modelName,
        usage,
        resolvedModel: response.model,
        systemFingerprint: null,
        finishReason: response.stop_reason ?? undefined,
        latencyMs,
        requestId: response.id,
      };
    } catch (error) {
      console.error('Anthropic sendMessage error:', error);

      await recordAiCall({
        stepId,
        context: options?.recordContext,
        provider: 'anthropic',
        requestedModel: this.modelName,
        latencyMs: Date.now() - startedAt,
        prompt,
        error: error instanceof Error ? error.message : String(error),
      });

      if (error instanceof ClaudeIncompleteResponseError) throw error;
      throw new Error(
        `Failed to send message to Claude: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }
}
