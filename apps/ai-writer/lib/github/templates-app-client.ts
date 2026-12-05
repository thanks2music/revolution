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

// 自動生成の辞書 (650KB、base64 の JSON で 900KB ほど) も読むので、余裕を見て 30 秒
const REQUEST_TIMEOUT_MS = 30_000;

function fetchWithTimeout(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
}

export function createTemplatesAppClient(config: TemplatesAppConfig): Octokit {
  return new AppOctokit({
    authStrategy: createAppAuth,
    auth: { appId: config.appId, installationId: config.installationId, privateKey: config.privateKey },
    userAgent: 'revolution-ai-writer-masters-draft',
    // Octokit 22 (@octokit/request 10) は request.timeout を読まない (fetch に渡すのは signal だけ)。
    // リクエストごとに打ち切る fetch を渡す (GitHub が応答しないと、記事 PR の手前で Job が止まるため)
    request: { fetch: fetchWithTimeout },
    // plugin-retry の既定 (400, 401, 403, 404, 410, 422, 451) に 409 を足す。送り直すのは 429・5xx・通信の失敗
    retry: { doNotRetry: [400, 401, 403, 404, 409, 410, 422, 451] },
    // rate limit は 1 回だけ待って送り直し、secondary rate limit は送り直さない (client.ts より少なめ。
    // 下書きは記事 PR の手前で動くので長く待たず、失敗は記事 PR の本文と Sentry で知らせる)
    throttle: {
      onRateLimit: (_retryAfter, _options, _octokit, retryCount) => retryCount < 1,
      onSecondaryRateLimit: () => false,
    },
  });
}
