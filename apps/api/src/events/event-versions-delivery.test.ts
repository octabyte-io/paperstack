import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditRecorder, bySystem, type NewAuditEntry } from '../audit/recorder.js';
import { Database } from '../database/database.js';
import type { RunningWorker } from '../start-worker.js';
import { readAuditLog, readEntry, recorderSending } from '../testing/audit.js';
import { shortDeliveryTimings, StandInHandler } from '../testing/stand-in-handlers.js';
import { startTestWorker } from '../testing/test-worker.js';
import { twoVersionsSent } from '../testing/two-versions-sent.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import type { EventHandler } from './event-handler.js';
import type { SentEvents } from './sent-events.js';

// The worker delivering an event whose name is sent in two versions side by side (see the ADR on
// each plugin naming the version it wants): a built-in handler takes the newest, a handler choosing
// a version takes that one, the same event once each.
describe('event delivery of an event sent in two versions', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let workers: RunningWorker[] = [];

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterEach(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    workers = [];
  });

  afterAll(async () => {
    await harness.stop();
  });

  const startWorker = async (handlers: readonly EventHandler[], sentEvents?: SentEvents) => {
    workers.push(
      await startTestWorker({
        ...harness,
        takesNoJobs: true,
        handlers,
        deliveryTimings: shortDeliveryTimings(),
        sentEvents,
      }),
    );
  };

  /** Renames document `documentId` from `Title 0` to `Title 1` (sending `document.updated`) through `recorder`. */
  const rename = (documentId: string, recorder = harness.api.get(AuditRecorder)) => {
    const entry: NewAuditEntry = {
      activity: 'document.edited',
      subject: { kind: 'document', id: documentId, name: 'Title 1' },
      details: { title: { from: 'Title 0', to: 'Title 1' } },
      event: { changes: { title: { from: 'Title 0', to: 'Title 1' } } },
    };
    return harness.api
      .get(Database)
      .db.transaction((tx) => recorder.record(tx, bySystem(harness.owner.organizationId), entry));
  };

  const waitUntil = (check: () => unknown, timeout = 10_000) =>
    vi.waitFor(check, { timeout, interval: 20 });

  /** A stand-in handler hearing `version` of every event, as a plugin naming it does. */
  const hearing = (name: string, version: number | undefined) =>
    Object.assign(new StandInHandler(name), { versionOf: () => version });

  it('hands a built-in handler the newest version, and one choosing a version that one, the same event once each', async () => {
    const sent = twoVersionsSent();
    const builtIn = new StandInHandler('search-text');
    const older = hearing('older', 1);
    await startWorker([builtIn, older], sent);

    await rename(randomUUID(), recorderSending(sent));

    await waitUntil(() => {
      expect(builtIn.received).toHaveLength(1);
      expect(older.received).toHaveLength(1);
    });
    expect(builtIn.received[0]).toMatchObject({
      version: 2,
      data: { changes: { title: { from: 'Title 0', to: 'Title 1' } } },
    });
    expect(older.received[0]).toMatchObject({ version: 1, data: { fields: ['title'] } });
    expect(older.received[0]?.id).toBe(builtIn.received[0]?.id);
  });

  it('drops, saying why, an event that holds no data of the version a handler hears', async () => {
    const newer = hearing('newer', 2);
    await startWorker([newer]);

    await rename(randomUUID());

    await waitUntil(async () => {
      const [entry] = await readAuditLog(harness.url, harness.cookie, 'activity=document.edited');
      expect((await readEntry(harness.url, harness.cookie, entry?.id ?? '')).event).toMatchObject({
        handlers: [
          {
            name: 'newer',
            state: 'dropped',
            lastError:
              'The event holds no version 2 of document.updated: it was saved before that version was sent',
          },
        ],
      });
    });
    expect(newer.received).toEqual([]);
  });
});
