import { errorReport, type ErrorReportSettings, sendErrorReport } from '@paperstack/error-reports';
import packageJson from '../package.json';
import { requestIdHeader } from './request-id';
import type { WebLog } from './web-log';

/** Where web's reports go (`SENTRY_DSN` read, with the environment), or nothing while they are off. */
type ReportTo = ErrorReportSettings | undefined;

/** What Next.js tells `onRequestError` of the request a server error happened in. */
export interface FailedRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

/** What Next.js tells `onRequestError` of where the error happened: the route's pattern. */
export interface FailedRoute {
  /** The route as its folders name it, such as `/settings/[section]`: never the real address. */
  routePath: string;
}

/** Says at start-up whether web's server errors are reported, and to which tracker host. */
export function sayWhereReportsGo(to: ReportTo, log: WebLog): void {
  log(
    'info',
    'ErrorReports',
    to === undefined
      ? 'Error reports off: SENTRY_DSN is not set'
      : `Error reports on: sending to ${to.host}`,
    {},
  );
}

/**
 * Reports a server error of web (Next.js's `onRequestError`) to the admin's own tracker (ADR
 * 0127), when `SENTRY_DSN` is set: the same allow-listed report as the api's and the worker's,
 * with web's request id, the request's method and the route's pattern. Nothing is sent, with no
 * network call, while it is unset; a report that can't be sent is one warning line. The browser
 * never reports.
 */
export async function reportServerError(
  to: ReportTo,
  error: unknown,
  request: FailedRequest,
  route: FailedRoute,
  log: WebLog,
): Promise<void> {
  if (to === undefined) return;
  const requestId = request.headers[requestIdHeader];
  const report = errorReport(
    error,
    {
      app: 'web',
      release: packageJson.version,
      environment: to.environment,
      ...(typeof requestId === 'string' && { requestId }),
      request: { method: request.method, route: route.routePath, status: 500 },
    },
    { at: new Date(), root: `${process.cwd()}/` },
  );
  const warning = await sendErrorReport(to, report, {
    version: packageJson.version,
    sentAt: new Date(),
  });
  if (warning !== undefined) log('warn', 'ErrorReports', warning, {});
}
