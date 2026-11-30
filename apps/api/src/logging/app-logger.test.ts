import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogLevelName } from '@paperstack/error-reports';
import { AppLogger } from './app-logger.js';
import { runInRequestContext } from './request-context.js';

/** A JSON logger at `level` and the parsed lines it wrote. */
function jsonLogger(level: LogLevelName = 'debug', app: 'api' | 'worker' = 'api') {
  const lines: Record<string, unknown>[] = [];
  const logger = new AppLogger({
    app,
    level,
    json: true,
    write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
  });
  return { logger, lines };
}

/** Writes one line at each level through `logger`. */
function logAtEveryLevel(logger: AppLogger): void {
  logger.debug('A debug line', 'Test');
  logger.log('An info line', 'Test');
  logger.warn('A warn line', 'Test');
  logger.error('An error line', 'Test');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a log line in the built images', () => {
  it("is one JSON line with Nest's fields, the app and the request id", () => {
    const { logger, lines } = jsonLogger();

    runInRequestContext({ requestId: 'b7d5e1f0-4c4c-4f43-9a51-1f0f6f1b2c3d' }, () => {
      logger.log('Request ended', { method: 'GET', status: 200, durationMs: 12 }, 'Request');
    });

    expect(lines).toEqual([
      {
        level: 'info',
        pid: process.pid,
        timestamp: expect.any(Number) as number,
        message: 'Request ended',
        context: 'Request',
        app: 'api',
        requestId: 'b7d5e1f0-4c4c-4f43-9a51-1f0f6f1b2c3d',
        method: 'GET',
        status: 200,
        durationMs: 12,
      },
    ]);
  });

  it('carries no request id outside a request', () => {
    const { logger, lines } = jsonLogger('info', 'worker');

    logger.log('Swept 3 ended sessions', 'Sessions');

    expect(lines).toEqual([
      expect.objectContaining({ app: 'worker', message: 'Swept 3 ended sessions' }),
    ]);
    expect(lines[0]).not.toHaveProperty('requestId');
  });

  it('keeps every fixed field and drops any other', () => {
    const { logger, lines } = jsonLogger();
    const fixed = {
      userId: 'u1',
      method: 'POST',
      path: '/api/v1/documents',
      status: 201,
      durationMs: 5,
      queue: 'thumbnails',
      jobId: 'j1',
      versionId: 'v1',
      eventId: 'e1',
      handler: 'h1',
      plugin: 'ocr',
      runId: 'r1',
      item: 'i1',
      attempt: 2,
    };

    logger.log('Done', { ...fixed, email: 'sara@example.com', ip: '203.0.113.9' }, 'Test');

    const { level, pid, timestamp, message, context, app, ...fields } = lines[0] ?? {};
    expect({ level, pid, timestamp, message, context, app }).toMatchObject({
      level: 'info',
      message: 'Done',
      context: 'Test',
      app: 'api',
    });
    expect(fields).toEqual(fixed);
  });

  it('names its level error, warn, info or debug', () => {
    const { logger, lines } = jsonLogger('debug');

    logAtEveryLevel(logger);

    expect(lines.map((line) => line.level)).toEqual(['debug', 'info', 'warn', 'error']);
  });

  it.each([
    ['error', ['error']],
    ['warn', ['warn', 'error']],
    ['info', ['info', 'warn', 'error']],
    ['debug', ['debug', 'info', 'warn', 'error']],
  ] as const)('at LOG_LEVEL=%s keeps only %j', (level, kept) => {
    const { logger, lines } = jsonLogger(level);

    logAtEveryLevel(logger);

    expect(lines.map((line) => line.level)).toEqual(kept);
  });

  it("is what Nest's own loggers write once the app uses it", () => {
    const { logger, lines } = jsonLogger();
    Logger.overrideLogger(logger);

    runInRequestContext({ requestId: 'r-1' }, () => {
      new Logger('Problem').error('Something failed');
    });

    expect(lines).toEqual([
      expect.objectContaining({
        level: 'error',
        context: 'Problem',
        message: 'Something failed',
        requestId: 'r-1',
      }),
    ]);
  });
});

describe('a log line under pnpm dev', () => {
  it('is readable coloured text naming the app, the level and the request id', () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    const logger = new AppLogger({ app: 'api', level: 'info', json: false });

    runInRequestContext({ requestId: 'r-2' }, () => {
      logger.log('Request ended', { status: 200 }, 'Request');
    });
    logger.debug('Not shown at info', 'Request');

    expect(written).toHaveLength(1);
    const line = written[0] ?? '';
    expect(line).toContain('\u001b[');
    // eslint-disable-next-line no-control-regex -- strips the colour codes to read the words
    const plain = line.replace(/\u001b\[[\d;]+m/g, '');
    expect(plain).toMatch(/^\[api\] \d+ {2}- .+ {5}LOG \[Request\] Request ended /);
    expect(plain).toContain("requestId: 'r-2'");
    expect(plain).toContain('status: 200');
    expect(() => JSON.parse(plain) as unknown).toThrow();
  });
});
