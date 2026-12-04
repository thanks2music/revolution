/**
 * Layer 1: Claude の structured outputs に渡すスキーマの判定 (omt #409)。
 */

import {
  CLAUDE_SCHEMA_UNION_LIMIT,
  buildClaudeOutputConfig,
  claudeSchemaLimitViolation,
  countOptionalParameters,
  countUnionParameters,
  omitPropertiesNotAskedOfClaude,
} from '@/lib/ai/claude-output-format';
import { zodToOpenAiSchema } from '@/lib/utils/zod-to-openai-schema';
import { ExtractionResponseSchema } from '@revolution/schemas/extraction-response';
import { TitleResponseSchema } from '@revolution/schemas/title-response';
import { ArticleSelectionResponseSchema } from '@revolution/schemas/article-selection-response';
import { ContentGenerationResponseSchema } from '@revolution/schemas/content-generation-response';
import { SubpageDetectionResponseSchema } from '@revolution/schemas/subpage-detection-response';
import { RssExtractionResponseSchema } from '@revolution/schemas/rss-extraction-response';
import { SubpageExtractionResponseSchema } from '@revolution/schemas/subpage-extraction-response';
import { LeadSlotsSchema } from '@revolution/schemas/lead-response';
import { ExcerptResponseSchema } from '@revolution/schemas/excerpt-response';
import { ArticlePointsResponseSchema } from '@revolution/schemas/article-points-response';
import { claudeVisionResponseJsonSchema } from '@/lib/services/vision-api/claude-vision-response-schema';

describe('countUnionParameters', () => {
  it('type の配列と anyOf を数える (1 つの型だけの type 配列は数えない)', () => {
    const schema = {
      type: 'object',
      properties: {
        a: { type: ['string', 'null'] },
        b: { anyOf: [{ type: 'string' }, { type: 'number' }] },
        c: { type: ['string'] },
        d: { type: 'array', items: { type: ['number', 'null'] } },
      },
    };
    expect(countUnionParameters(schema)).toBe(3);
  });
});

describe('countOptionalParameters', () => {
  it('required に無い項目を、入れ子の object も含めて数える', () => {
    const schema = {
      type: 'object',
      properties: { a: { type: 'string' }, b: { type: 'object', properties: { x: {}, y: {} }, required: ['x'] } },
      required: ['a'],
    };
    expect(countOptionalParameters(schema)).toBe(2);
  });
});

describe('claudeSchemaLimitViolation', () => {
  it('詳細抽出のスキーマは上限を超える (API の 400 で確かめた 53 個 + 2026-11-30 の works[].media_type で 54 個 + 2026-12-04 の会場情報・グッズ詳細リストで 62 個)', () => {
    const schema = zodToOpenAiSchema(ExtractionResponseSchema, 'E').schema;
    expect(countUnionParameters(schema)).toBe(62);
    expect(claudeSchemaLimitViolation(schema)).toContain(`limit: ${CLAUDE_SCHEMA_UNION_LIMIT}`);
  });

  it.each([
    ['Title', TitleResponseSchema],
    ['ArticleSelection', ArticleSelectionResponseSchema],
    ['ContentGeneration', ContentGenerationResponseSchema],
    ['SubpageDetection', SubpageDetectionResponseSchema],
    ['RssExtraction', RssExtractionResponseSchema],
    ['SubpageExtraction', SubpageExtractionResponseSchema],
    ['LeadSlots', LeadSlotsSchema],
    ['Excerpt', ExcerptResponseSchema],
    ['ArticlePoints', ArticlePointsResponseSchema],
  ])('%s のスキーマは上限に収まる', (_name, zodSchema) => {
    expect(claudeSchemaLimitViolation(zodToOpenAiSchema(zodSchema, 'S').schema)).toBeNull();
  });

  it.each(['menu', 'goods', 'novelty'])('Vision の %s の生の答えのスキーマは上限に収まる', (category) => {
    const schema = claudeVisionResponseJsonSchema(category);
    expect(schema).toBeDefined();
    expect(claudeSchemaLimitViolation(schema!)).toBeNull();
  });
});

describe('buildClaudeOutputConfig', () => {
  const schema = { type: 'object', properties: {}, required: [], additionalProperties: false };

  it('スキーマがあれば format を足し、effort は既定の low を残す', () => {
    expect(buildClaudeOutputConfig(schema, 'step')).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema },
    });
  });

  it('スキーマが無ければ effort だけ', () => {
    expect(buildClaudeOutputConfig(undefined, 'step')).toEqual({ effort: 'low' });
  });

  it('effort を渡せば上書きする', () => {
    expect(buildClaudeOutputConfig(undefined, 'step', 'medium')).toEqual({ effort: 'medium' });
  });

  it('上限を超えるスキーマは送らず、警告は 1 つのスキーマにつき 1 回だけ', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const tooComplex = zodToOpenAiSchema(ExtractionResponseSchema, 'E').schema;

    expect(buildClaudeOutputConfig(tooComplex, 'detail-extraction')).toEqual({ effort: 'low' });
    expect(buildClaudeOutputConfig(tooComplex, 'detail-extraction')).toEqual({ effort: 'low' });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('omitPropertiesNotAskedOfClaude', () => {
  it('_reasoning を properties と required から除く (入れ子の object も。元は変えない)', () => {
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        _reasoning: { type: 'string' },
        pages: {
          type: 'array',
          items: {
            type: 'object',
            properties: { url: { type: 'string' }, _reasoning: { type: ['string', 'null'] } },
            required: ['url', '_reasoning'],
          },
        },
      },
      required: ['title', '_reasoning', 'pages'],
      additionalProperties: false,
    };
    const original = JSON.stringify(schema);

    expect(omitPropertiesNotAskedOfClaude(schema)).toEqual({
      type: 'object',
      properties: {
        title: { type: 'string' },
        pages: {
          type: 'array',
          items: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
        },
      },
      required: ['title', 'pages'],
      additionalProperties: false,
    });
    expect(JSON.stringify(schema)).toBe(original);
  });

  it('buildClaudeOutputConfig は、タイトルのスキーマから _reasoning を除いて送る', () => {
    const schema = zodToOpenAiSchema(TitleResponseSchema, 'T').schema;
    const config = buildClaudeOutputConfig(schema, 'title-generation', 'medium');

    expect(config.format?.schema).toMatchObject({ required: ['title'] });
    expect(Object.keys((config.format?.schema as { properties: object }).properties)).toEqual(['title']);
  });
});
