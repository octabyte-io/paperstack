import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditRecorder, bySystem, type NewAuditEntry } from '../audit/recorder.js';
import { Database, type Transaction } from '../database/database.js';
import type { RunningWorker } from '../start-worker.js';
import { readAuditLog, readEntry } from '../testing/audit.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { gate, shortDeliveryTimings, StandInHandler } from '../testing/stand-in-handlers.js';
import { TestClock } from '../testing/test-clock.js';
import { startTestWorker } from '../testing/test-worker.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import type { EventHandler } from './event-handler.js';
import type { StoredEvent } from './event-shapes.js';

// The worker delivering saved events to its handlers, seen from outside: what stand-in handlers
// receive, and the `event` part of the audit entry that sent each event. Events are saved the one
// way they ever are, through the audit recorder, here as renames of documents named by id.
describe('event delivery', () => {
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

  const startWorker = async (
    handlers: readonly EventHandler[],
    more: Partial<Parameters<typeof startTestWorker>[0]> = {},
  ) => {
    const worker = await startTestWorker({
      ...harness,
      takesNoJobs: true,
      handlers,
      deliveryTimings: shortDeliveryTimings(),
      ...more,
    });
    workers.push(worker);
    return worker;
  };

  /** The entry renaming document `documentId` to `Title <n>`, which sends `document.updated`. */
  const renamed = (documentId: string, n: number): NewAuditEntry => ({
    activity: 'document.edited',
    subject: { kind: 'document', id: documentId, name: `Title ${String(n)}` },
    details: { title: { from: `Title ${String(n - 1)}`, to: `Title ${String(n)}` } },
    event: { changes: { title: { from: `Title ${String(n - 1)}`, to: `Title ${String(n)}` } } },
  });

  const recordIn = (tx: Transaction, entry: NewAuditEntry) =>
    harness.api.get(AuditRecorder).record(tx, bySystem(harness.owner.organizationId), entry);

  /** Renames `documentId` to `Title <n>` for each `n`, one change after the other. */
  const rename = async (documentId: string, ...ns: number[]) => {
    for (const n of ns) {
      await harness.api.get(Database).db.transaction((tx) => recordIn(tx, renamed(documentId, n)));
    }
  };

  /** What `handler` received, as `<document>: <title>` lines; only `only`'s when given. */
  const lines = (handler: StandInHandler, names: Record<string, string>, only?: string) =>
    handler.received
      .map((event) => {
        const { changes } = event.data as { changes: { title: { to: string } } };
        return `${names[event.subject.id] ?? '?'}: ${changes.title.to}`;
      })
      .filter((line) => only === undefined || line.startsWith(`${only}:`));

  const waitUntil = (check: () => unknown, timeout = 10_000) =>
    vi.waitFor(check, { timeout, interval: 20 });

  /** The event part of the newest rename's audit entry. */
  const newestRenameEvent = async () => {
    const [entry] = await readAuditLog(harness.url, harness.cookie, 'activity=document.edited');
    return (await readEntry(harness.url, harness.cookie, entry?.id ?? '')).event;
  };

  const eventOfEntry = async (event: StoredEvent | undefined) =>
    (await readEntry(harness.url, harness.cookie, event?.auditEntryId ?? '')).event;

  it("hands each handler a document's events in order, one handler or document never holding up another", async () => {
    const [invoice, contract] = [randomUUID(), randomUUID()];
    const names = { [invoice]: 'Invoice', [contract]: 'Contract' };
    const held = gate();
    const slow = new StandInHandler('slow', ['document.updated'], (event) =>
      event.subject.id === invoice ? held.passed : Promise.resolve(),
    );
    const quick = new StandInHandler('quick');
    await startWorker([slow, quick]);

    await rename(invoice, 1, 2);
    await rename(contract, 1);

    await waitUntil(() => {
      expect(lines(quick, names, 'Invoice')).toEqual(['Invoice: Title 1', 'Invoice: Title 2']);
      expect(lines(quick, names, 'Contract')).toEqual(['Contract: Title 1']);
      expect(lines(slow, names)).toEqual(['Contract: Title 1']);
    });
    held.open();
    await waitUntil(() => {
      expect(lines(slow, names)).toEqual([
        'Contract: Title 1',
        'Invoice: Title 1',
        'Invoice: Title 2',
      ]);
    });
  });

  it('delivers an event with a lower id that commits after a later one', async () => {
    const [invoice, contract] = [randomUUID(), randomUUID()];
    const names = { [invoice]: 'Invoice', [contract]: 'Contract' };
    const handler = new StandInHandler('quick');
    await startWorker([handler]);
    const saved = gate();
    const commit = gate();
    const late = harness.api.get(Database).db.transaction(async (tx) => {
      await recordIn(tx, renamed(invoice, 1));
      saved.open();
      await commit.passed;
    });
    await saved.passed;

    await rename(contract, 1);
    await waitUntil(() => {
      expect(lines(handler, names)).toEqual(['Contract: Title 1']);
    });
    commit.open();
    await late;

    await waitUntil(() => {
      expect(lines(handler, names)).toEqual(['Contract: Title 1', 'Invoice: Title 1']);
    });
    const [contractEvent, invoiceEvent] = handler.received;
    expect(String(invoiceEvent?.id) < String(contractEvent?.id)).toBe(true);
  });

  it('is woken at once by a saved event', async () => {
    const handler = new StandInHandler('quick');
    await startWorker([handler]);

    await rename(randomUUID(), 1);

    await waitUntil(() => {
      expect(handler.received).toHaveLength(1);
    }, 2000);
  });

  it('finds an event nothing woke it for at its backstop check', async () => {
    const handler = new StandInHandler('quick');
    await startWorker([handler], { deliveryTimings: shortDeliveryTimings({ backstopMs: 200 }) });
    const documentId = randomUUID();

    // Saved by hand, with no NOTIFY, as if the wake-up got lost.
    await harness.sql(
      `insert into events (name, version, happened_at, organization_id, doer_kind, subject_kind, subject_id, data)
       values ('document.updated', 1, now(), $1, 'system', 'document', $2, $3)`,
      [
        harness.owner.organizationId,
        documentId,
        JSON.stringify({ changes: { title: { from: 'Title 0', to: 'Title 1' } } }),
      ],
    );

    await waitUntil(() => {
      expect(lines(handler, { [documentId]: 'Invoice' })).toEqual(['Invoice: Title 1']);
    });
  });

  it('finishes at once an event no handler wants', async () => {
    const clock = new TestClock();
    await startWorker([new StandInHandler('uploads', ['document.created'])], { clock });

    await rename(randomUUID(), 1);

    await waitUntil(async () => {
      expect(await newestRenameEvent()).toMatchObject({
        status: 'nobody_listens',
        finishedAt: '2026-03-01T09:00:00.000Z',
        keptUntil: '2026-03-31T09:00:00.000Z',
        handlers: [],
      });
    });
  });

  it('reads an event every handler finished as delivered, kept 30 days from then', async () => {
    const clock = new TestClock();
    const handlers = [new StandInHandler('search-text'), new StandInHandler('thumbnail')];
    await startWorker(handlers, { clock });

    await rename(randomUUID(), 1);

    await waitUntil(async () => {
      expect(await newestRenameEvent()).toMatchObject({
        status: 'delivered',
        finishedAt: '2026-03-01T09:00:00.000Z',
        keptUntil: '2026-03-31T09:00:00.000Z',
        handlers: [
          { name: 'search-text', state: 'done', lastError: null, nextTryAt: null },
          { name: 'thumbnail', state: 'done', lastError: null, nextTryAt: null },
        ],
      });
    });
  });

  it('tries a failing handler 5 times with doubling waits, then sets the event aside for it and moves on', async () => {
    const documentId = randomUUID();
    const names = { [documentId]: 'Invoice' };
    const logger = new RecordingLogger();
    const failing = new StandInHandler('search-text', ['document.updated'], (event) => {
      const { changes } = event.data as { changes: { title: { to: string } } };
      return changes.title.to === 'Title 1'
        ? Promise.reject(new Error('Valkey is restarting'))
        : Promise.resolve();
    });
    const other = new StandInHandler('thumbnail');
    await startWorker([failing, other], { logger });

    await rename(documentId, 1, 2);

    await waitUntil(() => {
      expect(lines(failing, names)).toEqual(['Invoice: Title 2']);
    });
    expect(lines(other, names)).toEqual(['Invoice: Title 1', 'Invoice: Title 2']);
    const [firstEntry] = await readAuditLog(
      harness.url,
      harness.cookie,
      'activity=document.edited',
    ).then((entries) => entries.slice(-1));
    const event = (await readEntry(harness.url, harness.cookie, firstEntry?.id ?? '')).event;
    expect(event).toMatchObject({
      status: 'failed',
      handlers: [
        {
          name: 'search-text',
          state: 'failed',
          nextTryAt: null,
          lastError: 'Valkey is restarting',
        },
        { name: 'thumbnail', state: 'done', lastError: null },
      ],
    });
    const tries = event?.kept ? (event.handlers[0]?.tries ?? []) : [];
    expect(tries.map(({ error }) => error)).toEqual(Array(5).fill('Valkey is restarting'));
    const gaps = tries.slice(1).map(({ at }, n) => Date.parse(at) - Date.parse(tries[n]?.at ?? ''));
    gaps.forEach((gap, n) => {
      expect(gap).toBeGreaterThanOrEqual(50 * 2 ** n);
    });
    expect(logger.at('warn')).toEqual(
      [1, 2, 3, 4].map((n): unknown =>
        expect.stringMatching(
          new RegExp(
            String.raw`^The handler search-text failed on event \S+ \(document\.updated\)\. Try ${String(n)} of 5 failed: Valkey is restarting$`,
          ),
        ),
      ),
    );
    expect(logger.at('error')).toEqual([
      expect.stringMatching(
        /^The handler search-text gave up on event \S+ \(document\.updated\) after 5 tries: Valkey is restarting$/,
      ),
    ]);
  });

  it('reads an event as failed as soon as one handler gave up, while another is still under way', async () => {
    const held = gate();
    const failing = new StandInHandler('search-text', ['document.updated'], () =>
      Promise.reject(new Error('Valkey is restarting')),
    );
    const slow = new StandInHandler('thumbnail', ['document.updated'], () => held.passed);
    await startWorker([failing, slow]);

    await rename(randomUUID(), 1);

    await waitUntil(async () => {
      expect(await newestRenameEvent()).toMatchObject({
        status: 'failed',
        finishedAt: null,
        handlers: [
          { name: 'search-text', state: 'failed' },
          {
            name: 'thumbnail',
            state: expect.stringMatching(/^(waiting|trying_again)$/) as unknown,
          },
        ],
      });
    });
    held.open();
  });

  it("holds a document's later events for a handler only while it retries an earlier one", async () => {
    const [invoice, contract] = [randomUUID(), randomUUID()];
    const names = { [invoice]: 'Invoice', [contract]: 'Contract' };
    let failures = 0;
    const flaky = new StandInHandler('search-text', ['document.updated'], (event) => {
      const { changes } = event.data as { changes: { title: { to: string } } };
      if (event.subject.id !== invoice || changes.title.to !== 'Title 1' || failures > 0) {
        return Promise.resolve();
      }
      failures += 1;
      return Promise.reject(new Error('Valkey is restarting'));
    });
    const other = new StandInHandler('thumbnail');
    await startWorker([flaky, other], {
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 3000 }),
    });

    await rename(invoice, 1, 2);
    await rename(contract, 1);
    const [firstEntry] = await readAuditLog(
      harness.url,
      harness.cookie,
      'activity=document.edited',
    ).then((entries) => entries.filter(({ subject }) => subject.id === invoice).slice(-1));

    await waitUntil(async () => {
      expect(
        (await readEntry(harness.url, harness.cookie, firstEntry?.id ?? '')).event,
      ).toMatchObject({
        status: 'trying_again',
        handlers: [
          { name: 'search-text', state: 'trying_again' },
          { name: 'thumbnail', state: 'done' },
        ],
      });
      expect(lines(other, names, 'Invoice')).toEqual(['Invoice: Title 1', 'Invoice: Title 2']);
      expect(lines(other, names, 'Contract')).toEqual(['Contract: Title 1']);
      expect(lines(flaky, names)).toEqual(['Contract: Title 1']);
    });

    await waitUntil(() => {
      expect(lines(flaky, names, 'Invoice')).toEqual(['Invoice: Title 1', 'Invoice: Title 2']);
    });
  });

  it('shows a retried event trying again with its next try, then failed and finished once every handler is through', async () => {
    const secondTry = gate();
    const goOn = gate();
    let tries = 0;
    const failing = new StandInHandler('search-text', ['document.updated'], async () => {
      tries += 1;
      if (tries === 2) {
        secondTry.open();
        await goOn.passed;
      }
      throw new Error(`Valkey is restarting (try ${String(tries)})`);
    });
    const handlers = [failing, new StandInHandler('thumbnail')];
    await startWorker(handlers);

    await rename(randomUUID(), 1);

    // While the second try is under way, the first try's outcome is what is saved.
    await secondTry.passed;
    const waiting = await newestRenameEvent();
    expect(waiting).toMatchObject({
      status: 'trying_again',
      finishedAt: null,
      keptUntil: null,
      handlers: [
        {
          name: 'search-text',
          state: 'trying_again',
          tries: [{ error: 'Valkey is restarting (try 1)' }],
          lastError: 'Valkey is restarting (try 1)',
        },
        { name: 'thumbnail', state: 'done' },
      ],
    });
    const line = waiting?.kept ? waiting.handlers[0] : undefined;
    const wait = Date.parse(line?.nextTryAt ?? '') - Date.parse(line?.tries[0]?.at ?? '');
    expect(wait).toBeGreaterThanOrEqual(50);
    expect(wait).toBeLessThan(1000);
    goOn.open();

    await waitUntil(async () => {
      expect(await newestRenameEvent()).toMatchObject({
        status: 'failed',
        handlers: [
          {
            name: 'search-text',
            state: 'failed',
            tries: [1, 2, 3, 4, 5].map((n) => ({
              at: expect.any(String) as unknown,
              error: `Valkey is restarting (try ${String(n)})`,
            })),
            nextTryAt: null,
            lastError: 'Valkey is restarting (try 5)',
          },
          { name: 'thumbnail', state: 'done', lastError: null },
        ],
      });
    });
    const failed = await newestRenameEvent();
    const finishedAt = Date.parse((failed?.kept && failed.finishedAt) || '');
    expect(failed?.kept && failed.keptUntil).toBe(
      new Date(finishedAt + 30 * 24 * 60 * 60 * 1000).toISOString(),
    );
  });

  it('counts a try past the time limit as a failed try', async () => {
    let tries = 0;
    const stuck = new StandInHandler('thumbnail', ['document.updated'], () => {
      tries += 1;
      return tries === 1 ? new Promise<void>(() => undefined) : Promise.resolve();
    });
    await startWorker([stuck], { deliveryTimings: shortDeliveryTimings({ tryLimitMs: 100 }) });

    await rename(randomUUID(), 1);

    await waitUntil(() => {
      expect(stuck.received).toHaveLength(1);
    });
    await waitUntil(async () => {
      expect(await eventOfEntry(stuck.received[0])).toMatchObject({
        status: 'delivered',
        handlers: [
          {
            name: 'thumbnail',
            state: 'done',
            tries: [
              { at: expect.any(String) as unknown, error: 'It took longer than 0.1 seconds' },
              { at: expect.any(String) as unknown, error: null },
            ],
          },
        ],
      });
    });
  });

  it('gives a newly added handler only new events', async () => {
    const documentId = randomUUID();
    await startWorker([new StandInHandler('first')]);
    await rename(documentId, 1);
    await waitUntil(async () => {
      expect(await newestRenameEvent()).toMatchObject({ status: 'delivered' });
    });
    await Promise.all(workers.map((worker) => worker.close()));
    workers = [];

    const added = new StandInHandler('added');
    await startWorker([new StandInHandler('first'), added]);
    await rename(documentId, 2);

    await waitUntil(() => {
      expect(lines(added, { [documentId]: 'Invoice' })).toEqual(['Invoice: Title 2']);
    });
  });

  it.each([
    [
      'two handlers share a name',
      [new StandInHandler('thumbnail'), new StandInHandler('thumbnail')],
      /two handlers are named "thumbnail"/,
    ],
    [
      'a name breaks the naming rule',
      [new StandInHandler('Search_Text')],
      /"Search_Text" is neither lowercase letters and dashes nor plugin:<name>/,
    ],
    [
      'a handler wants an unknown event',
      [new StandInHandler('thumbnail', ['document.creatd' as 'document.created'])],
      /"thumbnail" wants "document.creatd", which is no event/,
    ],
  ])('refuses to start when %s', async (_, handlers, problem) => {
    await expect(startWorker(handlers)).rejects.toThrow(problem);
  });

  it('starts with a plugin name kept for plugins', async () => {
    const handler = new StandInHandler('plugin:invoice-reader');
    await startWorker([handler]);

    await rename(randomUUID(), 1);

    await waitUntil(() => {
      expect(handler.received).toHaveLength(1);
    });
  });

  it('still delivers everything, in order, when stopped and started again partway', async () => {
    const documentId = randomUUID();
    const handler = new StandInHandler(
      'quick',
      ['document.updated'],
      () => new Promise((resolve) => setTimeout(resolve, 30)),
    );
    const first = await startWorker([handler]);
    await rename(documentId, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10);

    await waitUntil(() => {
      expect(handler.received.length).toBeGreaterThanOrEqual(3);
    });
    await first.close();
    workers = [];
    const stoppedAt = handler.received.length;
    expect(stoppedAt).toBeLessThan(10);
    await startWorker([handler]);

    const all = Array.from({ length: 10 }, (_, at) => `Invoice: Title ${String(at + 1)}`);
    await waitUntil(() => {
      expect(lines(handler, { [documentId]: 'Invoice' })).toEqual(all);
    });
  });

  it('delivers each event once per handler, in order, with two workers', async () => {
    const documents = [randomUUID(), randomUUID(), randomUUID()];
    const names = Object.fromEntries(documents.map((id, at) => [id, `Document ${String(at)}`]));
    const pause = () => new Promise<void>((resolve) => setTimeout(resolve, Math.random() * 20));
    const handlers = [
      new StandInHandler('search-text', ['document.updated'], pause),
      new StandInHandler('thumbnail', ['document.updated'], pause),
    ];
    await startWorker(handlers);
    await startWorker(handlers);

    await Promise.all(documents.map((id) => rename(id, 1, 2, 3, 4, 5)));

    for (const handler of handlers) {
      await waitUntil(() => {
        expect(handler.received).toHaveLength(15);
      });
      for (const name of Object.values(names)) {
        expect(lines(handler, names, name)).toEqual(
          [1, 2, 3, 4, 5].map((n) => `${name}: Title ${String(n)}`),
        );
      }
    }
  });
});
