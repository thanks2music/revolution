/**
 * What a Vision call spent when it did not return a result.
 *
 * A model that answered is billed even when the answer is unusable (truncated, malformed; a blocked answer only
 * in part or not at all), and a retried call is billed for every attempt. The provider attaches what it spent to the error it throws, so
 * that the run's cost still counts the call.
 *
 * @module lib/services/vision-api/vision-call-usage
 */
import type { TokenUsage } from '@revolution/schemas/ai-provider-response';

const VISION_USAGE = Symbol('visionUsage');

/** Adds the tokens of one more attempt */
export function addTokenUsage(total: TokenUsage | undefined, usage: TokenUsage): TokenUsage {
  if (!total) return { ...usage };
  const sum: TokenUsage = {
    promptTokens: total.promptTokens + usage.promptTokens,
    completionTokens: total.completionTokens + usage.completionTokens,
    totalTokens: total.totalTokens + usage.totalTokens,
  };
  const cached = (total.cachedTokens ?? 0) + (usage.cachedTokens ?? 0);
  const created = (total.cacheCreationTokens ?? 0) + (usage.cacheCreationTokens ?? 0);
  if (cached) sum.cachedTokens = cached;
  if (created) sum.cacheCreationTokens = created;
  return sum;
}

/** Attaches what the failed call spent to its error and returns the error (an error that is not an object is returned as is) */
export function withVisionUsage<T>(error: T, usage: TokenUsage | undefined): T {
  if (usage && typeof error === 'object' && error !== null) {
    (error as Record<symbol, unknown>)[VISION_USAGE] = usage;
  }
  return error;
}

/** What a failed Vision call spent, if its provider said */
export function visionUsageOf(error: unknown): TokenUsage | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  return (error as Record<symbol, unknown>)[VISION_USAGE] as TokenUsage | undefined;
}
