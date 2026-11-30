import { type ErrorReportSettings, logLevelNames, sentryDsn } from '@paperstack/error-reports';
import { z } from 'zod';
import { readTrustedProxies } from './trusted-proxies';

// PORT (default 3000) is read by Next.js itself before any app code runs, so it is not listed here.
const settingsSchema = z.object({
  API_INTERNAL_URL: z.url({
    protocol: /^https?$/,
    error: (issue) => (issue.input === undefined ? 'is required' : 'must be an http(s) URL'),
  }),
  // The proxies whose forwarded headers web believes (ADR 0037); unset means localhost and the
  // private ranges.
  TRUSTED_PROXIES: z
    .string()
    .optional()
    .transform((setting, context) => {
      const read = readTrustedProxies(setting);
      if (read.ok) return read.trusts;
      context.addIssue({ code: 'custom', message: read.problem });
      return z.NEVER;
    }),
  /** How much web logs: errors only, warnings too, every page served (the default), or every detail. */
  LOG_LEVEL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(logLevelNames, { error: 'must be error, warn, info or debug' }).default('info'),
  ),
  /**
   * The admin's own Sentry-compatible tracker web's server errors are reported to (ADR 0127), as
   * for the api and the worker; unset or empty, reports are off.
   */
  SENTRY_DSN: z.preprocess((value) => (value === '' ? undefined : value), sentryDsn.optional()),
});

/**
 * The web app's settings, read from environment variables. `SENTRY_DSN` carries the environment
 * reports name, as the api's and the worker's: `NODE_ENV`, else `production`.
 */
export type Settings = Omit<z.infer<typeof settingsSchema>, 'SENTRY_DSN'> & {
  SENTRY_DSN?: ErrorReportSettings;
};

/**
 * Reads the settings from `env`. Returns them, or every problem found (one line each) when any
 * setting is missing or invalid.
 */
export function readSettings(
  env: NodeJS.ProcessEnv,
): { ok: true; settings: Settings } | { ok: false; problems: string[] } {
  const result = settingsSchema.safeParse(env);
  if (result.success) {
    const { SENTRY_DSN: dsn, ...rest } = result.data;
    // Next.js types NODE_ENV as always set; a hand-made env may leave it out or empty.
    const environment = (env.NODE_ENV as string | undefined) || 'production';
    return { ok: true, settings: { ...rest, ...(dsn && { SENTRY_DSN: { ...dsn, environment } }) } };
  }
  return {
    ok: false,
    problems: result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
  };
}

/** The settings of the running server. Boot already checked them (see `instrumentation.ts`). */
export function settings(): Settings {
  const result = readSettings(process.env);
  if (!result.ok) throw new Error(`Invalid settings: ${result.problems.join('; ')}`);
  return result.settings;
}
