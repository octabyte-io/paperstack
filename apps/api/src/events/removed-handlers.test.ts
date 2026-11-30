import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditRecorder, bySystem } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { startApi } from '../start-api.js';
import type { RunningWorker } from '../start-worker.js';
import { readAuditLog, readEntry } from '../testing/audit.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings, StandInHandler } from '../testing/stand-in-handlers.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { startTestWorker } from '../testing/test-worker.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import type { EventHandler } from './event-handler.js';

// A handler taken out of the worker's list while it still had events to do: the next worker to
// start drops its open done marks, so those events finish and are swept like any other.
describe('a handler removed from the worker', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let worker: RunningWorker | undefined;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
  });

  afterAll(async () => {
    await harness.stop();
  });

  const startWorker = async (
    handlers: readonly EventHandler[],
    more: Partial<Parameters<typeof startTestWorker>[0]> = {},
  ) => {
    await worker?.close();
    worker = await startTestWorker({
      ...harness,
      takesNoJobs: true,
      handlers,
      deliveryTimings: shortDeliveryTimings(),
      ...more,
    });
  };

  const waitUntil = (check: () => unknown) => vi.waitFor(check, { timeout: 10_000, interval: 20 });

  /** The event part of the newest rename's audit entry. */
  const renameEvent = async () => {
    const [entry] = await readAuditLog(harness.url, harness.cookie, 'activity=document.edited');
    return (await readEntry(harness.url, harness.cookie, entry?.id ?? '')).event;
  };

  /**
   * Renames a document while a worker runs `others` and a handler named `removed` that fails every
   * try, then stops that worker once the rename's event is trying again for it.
   */
  async function leaveOpenMark(...others: EventHandler[]): Promise<void> {
    const failing = new StandInHandler('removed', ['document.updated'], () =>
      Promise.reject(new Error('it went wrong')),
    );
    await startWorker([failing, ...others], {
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 60 * 60 * 1000 }),
    });
    await harness.api.get(Database).db.transaction((tx) =>
      harness.api.get(AuditRecorder).record(tx, bySystem(harness.owner.organizationId), {
        activity: 'document.edited',
        subject: { kind: 'document', id: randomUUID(), name: 'Invoice April' },
        details: { title: { from: 'Invoice March', to: 'Invoice April' } },
        event: { changes: { title: { from: 'Invoice March', to: 'Invoice April' } } },
      }),
    );
    await waitUntil(async () => {
      expect(await renameEvent()).toMatchObject({ status: 'trying_again' });
    });
    await worker?.close();
    worker = undefined;
  }

  it('has its open marks dropped at start-up, so the event finishes and is swept 30 days later', async () => {
    await leaveOpenMark(new StandInHandler('kept'));
    const logger = new RecordingLogger();

    await startWorker([new StandInHandler('kept')], { logger, clock: new TestClock() });

    await waitUntil(async () => {
      expect(await renameEvent()).toMatchObject({
        status: 'delivered',
        finishedAt: '2026-03-01T09:00:00.000Z',
        keptUntil: '2026-03-31T09:00:00.000Z',
        handlers: [
          { name: 'kept', state: 'done' },
          { name: 'removed', state: 'dropped', nextTryAt: null, lastError: 'it went wrong' },
        ],
      });
    });
    expect(logger.at('warn')).toEqual([
      'Dropped 1 open done mark of handlers no longer in the worker: removed',
    ]);
    expect(logger.at('error')).toEqual([]);

    const sweeping = new TestClock();
    sweeping.set(new Date('2026-03-31T09:00:00.001Z'));
    const sweeper = await startApi(testApiEnv(harness.databaseUrl), {
      logger: new RecordingLogger(),
      createApp: swapProviders({ provide: Clock, useValue: sweeping }),
    });
    try {
      expect(await renameEvent()).toEqual({ kept: false, name: 'document.updated' });
    } finally {
      await sweeper.close();
    }
  });

  it('leaves an event whose every handler was removed reading as nobody listens', async () => {
    await leaveOpenMark();

    await startWorker([new StandInHandler('uploads', ['document.created'])]);

    await waitUntil(async () => {
      expect(await renameEvent()).toMatchObject({
        status: 'nobody_listens',
        handlers: [{ name: 'removed', state: 'dropped' }],
      });
    });
  });
});
