import type { Instrumentation } from 'next';

// `next dev` sets development: readable text there, JSON lines in the built image.
const json = process.env.NODE_ENV !== 'development';

/** Web's log for every line written from here: JSON in the built image, readable text under `pnpm dev`. */
async function serverLog() {
  const { settings } = await import('./settings');
  const { webLog } = await import('./web-log');
  return webLog({ level: settings().LOG_LEVEL, json });
}

// Next.js calls `register` once when the server starts (not during `next build`).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Imported here so the Node.js-only code stays out of the edge bundle.
    const { checkSettingsAtBoot } = await import('./check-settings-at-boot');
    const { webLog } = await import('./web-log');
    // Before the settings are known good, the refusal is logged at its own level.
    checkSettingsAtBoot(process.env, webLog({ level: 'error', json }));
    const { watchRequests } = await import('./request-start');
    const { sayWhereReportsGo } = await import('./error-reports');
    const { settings } = await import('./settings');
    const { TRUSTED_PROXIES, SENTRY_DSN } = settings();
    const log = await serverLog();
    if (json) {
      // From here on, Next.js's own output and web's `console` lines are JSON lines too (ADR 0130).
      const { consoleAsLines } = await import('./console-lines');
      consoleAsLines(log);
    }
    watchRequests(TRUSTED_PROXIES, log);
    sayWhereReportsGo(SENTRY_DSN, log);
  }
}

// Next.js calls `onRequestError` for each error a page, route handler, server action or the proxy
// threw on the server: it is reported to the admin's tracker when `SENTRY_DSN` is set (ADR 0127).
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportServerError } = await import('./error-reports');
  const { settings } = await import('./settings');
  await reportServerError(settings().SENTRY_DSN, error, request, context, await serverLog());
};
