import type { ErrorReport } from './error-report.js';
import type { ErrorReportSettings } from './sentry-dsn.js';

/** How long one report may take to send before it is given up, unless the sender says. */
const sendTimeoutMs = 5000;

/**
 * Posts `report` to the tracker as a Sentry envelope, naming PaperStack `version` as the client,
 * `sentAt` as when it was sent, giving up after `timeoutMs` (5 seconds unless given). Never fails: answers the one warning line to write when the
 * tracker didn't take it, naming only the tracker's host (never the key or the report), else
 * nothing.
 */
export async function sendErrorReport(
  settings: ErrorReportSettings,
  report: ErrorReport,
  {
    version,
    sentAt,
    timeoutMs = sendTimeoutMs,
  }: { version: string; sentAt: Date; timeoutMs?: number },
): Promise<string | undefined> {
  const envelope = [
    JSON.stringify({ event_id: report.event_id, sent_at: sentAt.toISOString() }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(report),
  ].join('\n');
  try {
    const response = await fetch(settings.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-sentry-envelope',
        'x-sentry-auth': `Sentry sentry_version=7, sentry_client=paperstack/${version}, sentry_key=${settings.publicKey}`,
      },
      body: envelope,
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel();
    return response.ok
      ? undefined
      : `Error report not taken by ${settings.host}: ${String(response.status)}`;
  } catch {
    return `Error report could not be sent to ${settings.host}`;
  }
}
