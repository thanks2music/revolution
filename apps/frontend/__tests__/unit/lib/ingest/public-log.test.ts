import { describe, expect, it } from '@jest/globals';

import { describeAliases } from '@/lib/ingest/public-log';

describe('describeAliases', () => {
  it('public なログでは別名を出さず件数だけにする', () => {
    const text = describeAliases(['ひみつの別名', 'もう一つ'], true);
    expect(text).toBe('2 件 (別名は public のログに出さない)');
    expect(text).not.toContain('ひみつの別名');
  });

  it('手元のログでは別名をそのまま並べる', () => {
    expect(describeAliases(['a', 'b'], false)).toBe('a, b');
  });
});
