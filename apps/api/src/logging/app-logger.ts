import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import type { ApiImageApp, LogLevelName } from '@paperstack/error-reports';
import { currentRequestContext } from './request-context.js';

/** The Nest levels each `LOG_LEVEL` lets through. */
const nestLevels: Record<LogLevelName, LogLevel[]> = {
  error: ['fatal', 'error'],
  warn: ['fatal', 'error', 'warn'],
  info: ['fatal', 'error', 'warn', 'log'],
  debug: ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'],
};

/**
 * The fixed fields a log line may carry beyond Nest's `level`, `timestamp`, `pid`, `context` and
 * `message`, each only where it applies (ADR 0130). `app`, `requestId` and the doer's `userId`,
 * `tokenId` or `plugin` come from the logger and the request context; the rest are passed with the message.
 */
const logFieldNames = [
  'app',
  'requestId',
  'userId',
  'tokenId',
  'method',
  'path',
  'status',
  'durationMs',
  'queue',
  'jobId',
  'versionId',
  'eventId',
  'handler',
  'plugin',
  'runId',
  'item',
  'attempt',
] as const;

type LogFieldName = (typeof logFieldNames)[number];

/** The fields a caller passes after the message: `logger.log('Request ended', { status: 200 })`. */
export type LogFields = Partial<Record<Exclude<LogFieldName, 'app'>, string | number>>;

const passedFieldNames = new Set<string>(logFieldNames.filter((name) => name !== 'app'));

/** Only the listed fields of what was passed, so a line never carries anything else. */
function listedFields(params: Record<string, unknown> | undefined): LogFields {
  const fields: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(params ?? {})) {
    if (passedFieldNames.has(name) && (typeof value === 'string' || typeof value === 'number'))
      fields[name] = value;
  }
  return fields;
}

/** How an {@link AppLogger} writes. */
interface AppLoggerOptions {
  app: ApiImageApp;
  level: LogLevelName;
  /** One JSON line per entry (the built images) rather than readable coloured text (`pnpm dev`). */
  json: boolean;
  /** Where each JSON line goes; standard output (standard error for errors) unless given. */
  write?: (line: string) => void;
}

/**
 * PaperStack's logger: Nest's own `ConsoleLogger`, filtered by `LOG_LEVEL`, that adds `app`, the
 * request id of the work running now and the fixed fields to every line, and drops any other
 * field. Nest's `log` level is written as `info`, the word `LOG_LEVEL` uses.
 */
export class AppLogger extends ConsoleLogger {
  private readonly app: ApiImageApp;
  private readonly write?: (line: string) => void;

  constructor({ app, level, json, write }: AppLoggerOptions) {
    super({ logLevels: nestLevels[level], json, colors: !json, prefix: app, flattenParams: true });
    this.app = app;
    this.write = write;
  }

  protected override printMessages(
    messages: unknown[],
    context?: string,
    logLevel?: LogLevel,
    writeStreamType?: 'stdout' | 'stderr',
    errorStack?: unknown,
    params?: Record<string, unknown>,
  ): void {
    const request = currentRequestContext();
    const fields: LogFields = {
      ...(request && { requestId: request.requestId }),
      ...listedFields(params),
    };
    const anyFields = Object.keys(fields).length > 0 ? fields : undefined;
    super.printMessages(messages, context, logLevel, writeStreamType, errorStack, anyFields);
  }

  /** One JSON line: Nest's own record, with `info` for Nest's `log` and the app named. */
  protected override printAsJson(
    message: unknown,
    options: Parameters<ConsoleLogger['printAsJson']>[1],
  ): void {
    const { level, ...rest } = this.getJsonLogObject(message, options);
    const line = this.stringifyJsonLogObject({
      level: level === 'log' ? 'info' : level,
      ...rest,
      app: this.app,
    });
    if (this.write) this.write(line);
    else process[options.writeStreamType ?? 'stdout'].write(`${line}\n`);
  }
}

/**
 * The logger an app starts with: JSON lines unless run by `pnpm dev`, whose env files set
 * `NODE_ENV=development` (as `next dev` does for web).
 */
export function appLogger(
  app: ApiImageApp,
  level: LogLevelName,
  env: NodeJS.ProcessEnv,
): AppLogger {
  return new AppLogger({ app, level, json: env.NODE_ENV !== 'development' });
}
