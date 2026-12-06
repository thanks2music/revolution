/**
 * Layer 1: what a failed Vision call spent travels on its error, (retried attempts are added up with `sumUsage`).
 */
import { visionUsageOf, withVisionUsage } from '@/lib/services/vision-api/vision-call-usage';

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
