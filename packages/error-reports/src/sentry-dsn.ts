import { z } from 'zod';

/** Where error reports go, read from `SENTRY_DSN`; absent while reports are off (ADR 0127). */
export interface ErrorReportSettings {
  /** The tracker's host (with its port, if any): the one thing the logs and Settings show. */
  host: string;
  /** The tracker's envelope address, where each report is posted. */
  url: string;
  /** The DSN's public key, sent in the `X-Sentry-Auth` header; never logged. */
  publicKey: string;
  /** The environment the reports name: `NODE_ENV`, `production` when unset. */
  environment: string;
}

const dsnMessage = 'must be a DSN such as https://<key>@<tracker host>/<project id>';

/**
 * `SENTRY_DSN` as Sentry, GlitchTip and Bugsink give it: `https://<key>[:<old secret>]@<host>[/<path>]/<project id>`,
 * read as the tracker's host, its envelope address and the public key.
 */
export const sentryDsn = z.string().transform((value, context) => {
  const dsn = URL.canParse(value) ? new URL(value) : undefined;
  const project = /^(.*)\/([^/]+)$/.exec(dsn?.pathname ?? '');
  if (
    dsn === undefined ||
    (dsn.protocol !== 'https:' && dsn.protocol !== 'http:') ||
    dsn.username === '' ||
    dsn.search !== '' ||
    dsn.hash !== '' ||
    project?.[2] === undefined
  ) {
    context.addIssue(dsnMessage);
    return z.NEVER;
  }
  return {
    host: dsn.host,
    url: `${dsn.protocol}//${dsn.host}${project[1] ?? ''}/api/${project[2]}/envelope/`,
    publicKey: decodeURIComponent(dsn.username),
  };
});
