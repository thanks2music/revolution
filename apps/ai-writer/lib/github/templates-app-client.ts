/**
 * templates (private) に下書きの PR を作る GitHub App の Octokit (2026-12-06)。
 *
 * 記事 PR の PAT (`client.ts`) とは別の資格情報で、templates の Contents と Pull requests だけを書ける。
 * installation token は `@octokit/auth-app` が 1 時間ごとに作り直す。設定 (env) は `templates-app-config.ts`。
 *
 * `@octokit/auth-app` は ESM だけなので、jest (CJS) から読めない。このファイルは使う時に動的に import する
 * (`article-generation-mdx.service.ts`)。静的に import すると、サービスを読み込むテストが壊れる。
 */
import { createAppAuth } from '@octokit/auth-app';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import { Octokit } from '@octokit/rest';

import type { TemplatesAppConfig } from './templates-app-config';

const AppOctokit = Octokit.plugin(retry, throttling);

export function createTemplatesAppClient(config: TemplatesAppConfig): Octokit {
  return new AppOctokit({
    authStrategy: createAppAuth,
    auth: { appId: config.appId, installationId: config.installationId, privateKey: config.privateKey },
    userAgent: 'revolution-ai-writer-masters-draft',
    request: { timeout: 10_000 },
    retry: { doNotRetry: [400, 401, 403, 404, 422] }, // client.ts と同じ (429 と 5xx だけ送り直す)
    throttle: {
      onRateLimit: (_retryAfter, _options, _octokit, retryCount) => retryCount < 1,
      onSecondaryRateLimit: () => false,
    },
  });
}
