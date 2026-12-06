/**
 * Token usage arithmetic shared by the pipeline steps and the Vision providers (Layer 1).
 */
import type { TokenUsage } from '@revolution/schemas/ai-provider-response';

/** 使用量を合算する。キャッシュの項目は、どれかの呼び出しが報告したときだけ入れる (報告なしを 0 と見せない) */
export function sumUsage(usages: Array<TokenUsage | undefined>): TokenUsage | undefined {
  const present = usages.filter((usage): usage is TokenUsage => usage !== undefined);
  if (present.length === 0) return undefined;
  const total = (key: keyof TokenUsage) =>
    present.some((usage) => usage[key] !== undefined)
      ? present.reduce((sum, usage) => sum + (usage[key] ?? 0), 0)
      : undefined;
  return {
    promptTokens: total('promptTokens') ?? 0,
    completionTokens: total('completionTokens') ?? 0,
    totalTokens: total('totalTokens') ?? 0,
    ...(total('cachedTokens') !== undefined && { cachedTokens: total('cachedTokens') }),
    ...(total('cacheCreationTokens') !== undefined && { cacheCreationTokens: total('cacheCreationTokens') }),
  };
}
