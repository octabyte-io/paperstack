import { fileURLToPath } from 'node:url';
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  type ApiImageApp,
  errorReport,
  type ErrorReportSettings,
  type ReportFacts,
  sendErrorReport,
} from '@paperstack/error-reports';
import { Clock } from '../clock/clock.js';
import { currentRequestContext } from '../logging/request-context.js';
import { paperstackVersion } from '../version.js';

/** Where reports go, or undefined while they are off. */
export const ERROR_REPORT_SETTINGS = Symbol('ERROR_REPORT_SETTINGS');
/** Which app reports: `api` or `worker`. */
export const ERROR_REPORT_APP = Symbol('ERROR_REPORT_APP');

/** The api package's folder (`apps/api/` in the repo, `/app/` in the image): frames are relative to it. */
const appRoot = fileURLToPath(new URL('../../', import.meta.url));

/** How long a crash's report may take to send before the app stops anyway. */
const crashTimeoutMs = 2000;

/** What the place reporting an error knows of it: the request's or the job's facts, and the plugin's. */
export type ErrorFacts = Pick<ReportFacts, 'request' | 'job' | 'plugin'>;

/**
 * Sends unexpected errors to the admin's own Sentry-compatible tracker (ADR 0127), built from the
 * allowed fields only (`errorReport`), with the request id of the work it happened in. Does
 * nothing, with no network call, while `SENTRY_DSN` is unset. A report is sent in the background:
 * reporting never slows down or fails what reported it.
 */
@Injectable()
export class ErrorReporter implements OnApplicationShutdown {
  private readonly logger = new Logger('ErrorReports');
  private readonly sending = new Set<Promise<void>>();

  constructor(
    @Inject(ERROR_REPORT_SETTINGS) private readonly settings: ErrorReportSettings | undefined,
    @Inject(ERROR_REPORT_APP) private readonly app: ApiImageApp,
    private readonly clock: Clock,
  ) {}

  /** The tracker's host reports are sent to (with its port, if any); none while reports are off. */
  trackerHost(): string | undefined {
    return this.settings?.host;
  }

  /** Says at start-up whether reports are sent, and to which tracker host. */
  sayWhereReportsGo(): void {
    this.logger.log(
      this.settings === undefined
        ? 'Error reports off: SENTRY_DSN is not set'
        : `Error reports on: sending to ${this.settings.host}`,
    );
  }

  /** Reports `error` when reports are on; `facts` says which request or job it happened in. */
  report(error: unknown, facts: ErrorFacts = {}): void {
    const sent = this.sent(error, facts).finally(() => this.sending.delete(sent));
    this.sending.add(sent);
  }

  /**
   * Reports a crash nobody caught and waits for it to be sent, at most `crashTimeoutMs`: the app
   * stops right after (see `reportCrashes`).
   */
  reportCrash(error: unknown): Promise<void> {
    return this.sent(error, {}, crashTimeoutMs);
  }

  /** Builds and sends the report of `error`, done once sent or given up; nothing while reports are off. */
  private async sent(error: unknown, facts: ErrorFacts, timeoutMs?: number): Promise<void> {
    if (this.settings === undefined) return;
    const requestId = currentRequestContext()?.requestId;
    const report = errorReport(
      error,
      {
        app: this.app,
        release: paperstackVersion,
        environment: this.settings.environment,
        ...(requestId !== undefined && { requestId }),
        ...facts,
      },
      { at: this.clock.now(), root: appRoot },
    );
    const warning = await sendErrorReport(this.settings, report, {
      version: paperstackVersion,
      sentAt: this.clock.now(),
      ...(timeoutMs !== undefined && { timeoutMs }),
    });
    if (warning !== undefined) this.logger.warn(warning);
  }

  /** Lets the reports being sent finish (or time out) before the app stops. */
  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.sending);
  }
}
