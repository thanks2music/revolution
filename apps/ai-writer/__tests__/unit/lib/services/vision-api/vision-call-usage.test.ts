/**
 * Layer 1: what a failed Vision call spent travels on its error, and retried attempts add up.
 */
import { addTokenUsage, visionUsageOf, withVisionUsage } from '@/lib/services/vision-api/vision-call-usage';

describe('addTokenUsage', () => {
  it('starts from the first attempt and adds the next ones, cache tokens included', () => {
    const first = addTokenUsage(undefined, { promptTokens: 100, completionTokens: 10, totalTokens: 110 });
    const second = addTokenUsage(first, { promptTokens: 100, completionTokens: 20, totalTokens: 120, cachedTokens: 50 });

    expect(first).toEqual({ promptTokens: 100, completionTokens: 10, totalTokens: 110 });
    expect(second).toEqual({ promptTokens: 200, completionTokens: 30, totalTokens: 230, cachedTokens: 50 });
  });
});

describe('withVisionUsage / visionUsageOf', () => {
  const usage = { promptTokens: 100, completionTokens: 10, totalTokens: 110 };

  it('keeps the error itself (its class and message) and attaches the usage', () => {
    const error = new TypeError('blocked');

    expect(withVisionUsage(error, usage)).toBe(error);
    expect(visionUsageOf(error)).toEqual(usage);
  });

  it('reads nothing from an error without usage, or from a value that is not an object', () => {
    expect(visionUsageOf(new Error('x'))).toBeUndefined();
    expect(visionUsageOf(withVisionUsage('a string', usage))).toBeUndefined();
    expect(visionUsageOf(withVisionUsage(new Error('x'), undefined))).toBeUndefined();
  });
});
