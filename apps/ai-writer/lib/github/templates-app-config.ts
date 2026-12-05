/**
 * templates (private) に下書きの PR を作る GitHub App の設定を env から読む (2026-12-06)。
 *
 * env (3 つとも揃わなければ null。`op://` のままの値は未設定として扱う):
 * - `TEMPLATES_APP_ID`: App ID
 * - `TEMPLATES_APP_INSTALLATION_ID`: templates への installation の ID
 * - `TEMPLATES_APP_PRIVATE_KEY`: 秘密鍵 (PEM。GitHub の PKCS#1 のままでよい。`\n` と書いた改行も受ける)
 */
export interface TemplatesAppConfig {
  appId: string;
  installationId: number;
  privateKey: string;
}

function value(env: NodeJS.ProcessEnv, name: string): string | null {
  const raw = env[name]?.trim();
  return raw && !raw.startsWith('op://') ? raw : null;
}

/** env から GitHub App の設定を読む。足りなければ null (下書きの PR を作らない) */
export function readTemplatesAppConfig(env: NodeJS.ProcessEnv = process.env): TemplatesAppConfig | null {
  const appId = value(env, 'TEMPLATES_APP_ID');
  const installationId = Number(value(env, 'TEMPLATES_APP_INSTALLATION_ID'));
  const privateKey = value(env, 'TEMPLATES_APP_PRIVATE_KEY');
  if (appId === null || privateKey === null || !Number.isInteger(installationId) || installationId <= 0) return null;
  return { appId, installationId, privateKey: privateKey.replace(/\\n/g, '\n') };
}

