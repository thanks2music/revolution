/**
 * Claude の structured outputs (`output_config.format`) に JSON Schema を渡すかを決める (Layer 1、純粋関数)。
 *
 * Claude は Gemini の `responseMimeType` や OpenAI の `json_object` のような「スキーマなしで JSON だけ返す」
 * 指定を持たない。答えの形を縛るには JSON Schema を渡すしかない。
 *
 * ただし Anthropic はスキーマの複雑さに上限を設けていて、超えると 400 を返す
 * (`Schemas contains too many parameters with union types ... limit: 16 parameters with unions`)。
 * 上限を超えるスキーマは送らず、呼び出し側の読み取り (zod の検証) に任せる。
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/structured-outputs
 */

import type { Anthropic } from '@anthropic-ai/sdk';
import { CLAUDE_THINKING_SETTINGS } from '../config/claude-models';
import { isRecord, type RawRecord } from '../utils/llm-values';

/** 型が複数ある項目 (`type` が配列、または `anyOf`) の上限。2026-11-29 に API の 400 の本文で確かめた */
export const CLAUDE_SCHEMA_UNION_LIMIT = 16;

/** `required` に入っていない項目の上限 (公式ドキュメントの表) */
export const CLAUDE_SCHEMA_OPTIONAL_LIMIT = 24;

type JsonSchema = RawRecord;

/** スキーマの下の全ての節を、自分も含めて返す */
function collectNodes(schema: unknown, nodes: JsonSchema[] = []): JsonSchema[] {
  if (Array.isArray(schema)) {
    for (const item of schema) collectNodes(item, nodes);
    return nodes;
  }
  if (!isRecord(schema)) return nodes;

  nodes.push(schema);
  for (const value of Object.values(schema)) collectNodes(value, nodes);
  return nodes;
}

/** 型が複数ある節 (`type: ["string", "null"]` か `anyOf`) の数 */
export function countUnionParameters(schema: JsonSchema): number {
  return collectNodes(schema).filter(
    (node) => (Array.isArray(node.type) && node.type.length > 1) || Array.isArray(node.anyOf)
  ).length;
}

/** `properties` にあって `required` に無い項目の数 */
export function countOptionalParameters(schema: JsonSchema): number {
  return collectNodes(schema).reduce((count, node) => {
    if (!isRecord(node.properties)) return count;
    const required = new Set(Array.isArray(node.required) ? node.required : []);
    return count + Object.keys(node.properties).filter((key) => !required.has(key)).length;
  }, 0);
}

/**
 * Claude に頼まない項目。判断の理由を JSON に書かせる項目は、Claude の安全の仕組みが「推論を抜き出す」と
 * 判定して断ることがある (`stop_reason: "refusal"`、category `reasoning_extraction`)。公式も、推論を求める項目は
 * 避けて短い説明を頼むよう書いている。`_reasoning` はデバッグ用のログにしか使わず、読む側は無くても読める
 * (omt #409、2026-11-29 BOSS 決定)。
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/structured-outputs (Invalid outputs)
 */
const PROPERTIES_NOT_ASKED_OF_CLAUDE = new Set(['_reasoning']);

/** スキーマの全ての object から、Claude に頼まない項目を `properties` と `required` の両方で除く (元は変えない) */
export function omitPropertiesNotAskedOfClaude(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(omitPropertiesNotAskedOfClaude);
  if (!isRecord(schema)) return schema;

  const result: JsonSchema = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'properties' && isRecord(value)) {
      result.properties = Object.fromEntries(
        Object.entries(value)
          .filter(([name]) => !PROPERTIES_NOT_ASKED_OF_CLAUDE.has(name))
          .map(([name, child]) => [name, omitPropertiesNotAskedOfClaude(child)])
      );
    } else if (key === 'required' && Array.isArray(value)) {
      result.required = value.filter((name) => !PROPERTIES_NOT_ASKED_OF_CLAUDE.has(name));
    } else {
      result[key] = omitPropertiesNotAskedOfClaude(value);
    }
  }
  return result;
}

/** 上限を超えていれば、その理由を返す。収まっていれば null */
export function claudeSchemaLimitViolation(schema: JsonSchema): string | null {
  const unions = countUnionParameters(schema);
  if (unions > CLAUDE_SCHEMA_UNION_LIMIT) {
    return `${unions} parameters with union types (limit: ${CLAUDE_SCHEMA_UNION_LIMIT})`;
  }
  const optionals = countOptionalParameters(schema);
  if (optionals > CLAUDE_SCHEMA_OPTIONAL_LIMIT) {
    return `${optionals} optional parameters (limit: ${CLAUDE_SCHEMA_OPTIONAL_LIMIT})`;
  }
  return null;
}

/**
 * 渡されたスキーマごとの、Claude に送る形 (送れなければ null)。スキーマは各 service のモジュールの定数なので、
 * 判定と「送らない」の警告は 1 つのスキーマにつき 1 回で済む
 */
const claudeSchemaCache = new WeakMap<JsonSchema, JsonSchema | null>();

function claudeSchemaFor(schema: JsonSchema, label: string): JsonSchema | null {
  const cached = claudeSchemaCache.get(schema);
  if (cached !== undefined) return cached;

  const claudeSchema = omitPropertiesNotAskedOfClaude(schema) as JsonSchema;
  const violation = claudeSchemaLimitViolation(claudeSchema);
  if (violation) {
    console.warn(
      `[claude-output-format] ${label}: schema not sent to Claude (${violation}); the caller's parser validates the reply`
    );
  }
  const result = violation ? null : claudeSchema;
  claudeSchemaCache.set(schema, result);
  return result;
}

/**
 * `output_config` を作る。effort は `CLAUDE_THINKING_SETTINGS` の既定 (`effort` を渡せば上書き) で、
 * 渡せるスキーマなら `format` を足す。スキーマからは Claude に頼まない項目 (`_reasoning`) を除く。
 *
 * `output_config` は 1 つのオブジェクトなので、`...CLAUDE_THINKING_SETTINGS` の後に別の `output_config` を
 * 書くと effort が消える。必ずこの関数で 1 つにまとめる。
 */
export function buildClaudeOutputConfig(
  schema: JsonSchema | undefined,
  label: string,
  effort: Anthropic.OutputConfig['effort'] = CLAUDE_THINKING_SETTINGS.output_config.effort
): Anthropic.OutputConfig {
  const base: Anthropic.OutputConfig = { ...CLAUDE_THINKING_SETTINGS.output_config, effort };
  const claudeSchema = schema ? claudeSchemaFor(schema, label) : null;
  return claudeSchema ? { ...base, format: { type: 'json_schema', schema: claudeSchema } } : base;
}
