/**
 * readTemplatesAppConfig (Layer 1): 下書きの PR を作る GitHub App の設定を env から読む
 */
import { describe, expect, it, jest } from '@jest/globals';

import { readTemplatesAppConfig } from '@/lib/github/templates-app-config';

const ENV = {
  TEMPLATES_APP_ID: '123',
  TEMPLATES_APP_INSTALLATION_ID: '456',
  TEMPLATES_APP_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----\\nabc\\n-----END RSA PRIVATE KEY-----',
} as NodeJS.ProcessEnv;

describe('readTemplatesAppConfig', () => {
  it('3 つ揃えば設定を返し、`\\n` と書いた改行を戻す', () => {
    expect(readTemplatesAppConfig(ENV)).toEqual({
      appId: '123',
      installationId: 456,
      privateKey: '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
    });
  });

  it.each([
    ['ID が無い', { ...ENV, TEMPLATES_APP_ID: undefined }],
    ['installation ID が数でない', { ...ENV, TEMPLATES_APP_INSTALLATION_ID: 'abc' }],
    ['鍵が op:// のまま', { ...ENV, TEMPLATES_APP_PRIVATE_KEY: 'op://vault/item/key' }],
    ['鍵が空', { ...ENV, TEMPLATES_APP_PRIVATE_KEY: '  ' }],
  ])('%s なら null (下書きの PR を作らない)', (_label, env) => {
    expect(readTemplatesAppConfig(env as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe('readTemplatesAppConfig (一部だけある時)', () => {
  it('一部だけあれば警告を残し、1 つも無ければ何も言わない', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readTemplatesAppConfig({ TEMPLATES_APP_ID: '1' } as NodeJS.ProcessEnv)).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('TEMPLATES_APP_ID'));
    warn.mockClear();
    expect(readTemplatesAppConfig({} as NodeJS.ProcessEnv)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
