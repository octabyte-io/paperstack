import { EventEmitter } from 'node:events';
import { createServer } from 'node:net';
import { Logger } from '@nestjs/common';
import { sentryDsn } from '@paperstack/error-reports';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Clock } from '../clock/clock.js';
import { capturedLines } from '../testing/captured-lines.js';
import { type FakeSentry, startFakeSentry } from '../testing/fake-sentry/fake-sentry.js';
import { reportCrashes } from './crash-reports.js';
import { ErrorReporter } from './error-reporter.js';

// A crash nobody caught (ADR 0127): the app writes one fatal line, sends one report and waits for
// it at most 2 seconds, then exits 1 as Node itself would. The process is a stand-in here: a real
// crash would end the test run.

const { lines, logger } = capturedLines();

/** A reporter sending to `dsn`, or sending nothing without one. */
const reporterTo = (dsn?: string) =>
  new ErrorReporter(
    dsn === undefined ? undefined : { ...sentryDsn.parse(dsn), environment: 'test' },
    'worker',
    new Clock(),
  );

/** A stand-in process with crash hooks on, and the exit codes it was given. */
function crashingProcess(reporter: ErrorReporter) {
  const process = new EventEmitter();
  const exits: number[] = [];
  reportCrashes(reporter, { process, exit: (code) => exits.push(code) });
  return { process, exits };
}

/** A crash whose message carries an email, which no line or report may show. */
const crash = () => new TypeError('Cannot read the inbox of quill.marker@example.org');

describe('a crash nobody caught', () => {
  let fake: FakeSentry;

  beforeAll(async () => {
    fake = await startFakeSentry();
    // Lines written through Nest's own loggers go to the captured lines.
    Logger.overrideLogger(logger);
  });

  afterAll(async () => {
    await fake[Symbol.asyncDispose]();
  });

  beforeEach(() => {
    lines.length = 0;
    (fake.received as unknown[]).length = 0;
  });

  it.each(['uncaughtException', 'unhandledRejection'])(
    'on %s is reported once, logged as fatal, then exits 1',
    async (kind) => {
      const { process, exits } = crashingProcess(reporterTo(fake.dsn));

      process.emit(kind, crash());
      process.emit(kind, crash());

      await vi.waitFor(() => {
        expect(exits).toEqual([1]);
      });
      expect(fake.received).toHaveLength(1);
      expect(fake.received[0]?.event).toMatchObject({
        tags: { app: 'worker' },
        exception: { values: [{ type: 'TypeError', value: 'Cannot read the inbox of [removed]' }] },
      });
      expect(lines).toContainEqual(
        expect.objectContaining({
          level: 'fatal',
          context: 'Crash',
          message: 'Crashed: TypeError: Cannot read the inbox of [removed]',
        }),
      );
      expect(JSON.stringify([lines, fake.received])).not.toContain('marker');
    },
  );

  it('exits 1 after 2 seconds when the tracker does not answer', async () => {
    const silent = createServer(() => undefined).listen(0, '127.0.0.1');
    await new Promise((resolve) => silent.once('listening', resolve));
    const address = silent.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const { process, exits } = crashingProcess(
      reporterTo(`http://key@127.0.0.1:${String(port)}/1`),
    );
    const startedAt = performance.now();

    process.emit('uncaughtException', crash());

    await vi.waitFor(
      () => {
        expect(exits).toEqual([1]);
      },
      { timeout: 5000 },
    );
    expect(performance.now() - startedAt).toBeLessThan(3000);
    silent.close();
  });

  it('exits 1 at once, sending nothing, while reports are off', async () => {
    const { process, exits } = crashingProcess(reporterTo());

    process.emit('uncaughtException', crash());

    await vi.waitFor(() => {
      expect(exits).toEqual([1]);
    });
    expect(fake.received).toHaveLength(0);
  });
});
