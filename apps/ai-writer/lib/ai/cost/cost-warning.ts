/**
 * Log a cost problem and send a Sentry warning (no-op under tsx: the console line and the Slack line remain).
 * A warning, not an exception: the run goes on, and nobody needs waking for it
 */
import { Sentry } from '@/lib/observability/sentry';

export function warnCostProblem(
  title: string,
  fingerprint: string,
  line: string,
  error: unknown,
  extra: Record<string, unknown>
): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`${line}: ${message}`);
  Sentry.captureMessage(title, { level: 'warning', fingerprint: [fingerprint], extra: { ...extra, error: message } });
}
