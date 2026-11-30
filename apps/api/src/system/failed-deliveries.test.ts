import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditRecorder, bySystem } from '../audit/recorder.js';
import { Database } from '../database/database.js';
import { HandlerGaveUp } from '../events/event-handler.js';
import type { RunningWorker } from '../start-worker.js';
import { addDocuments } from '../testing/documents.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { shortDeliveryTimings, StandInHandler } from '../testing/stand-in-handlers.js';
import { startTestWorker } from '../testing/test-worker.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// Settings → System's failed event deliveries and their Retry (ADR 0140): every handler's failed
// lines, newest first, and Retry putting one, or all of them, back to waiting with 5 fresh tries.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** A call to the System queue api as `cookie`'s holder, answered as status and body. */
async function ask(harness: Harness, method: string, path: string, cookie = harness.cookie) {
  const response = await fetch(`${harness.url}/api/v1/system/queues/${path}`, {
    method,
    headers: { cookie },
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

/** One page of the failed deliveries, after `cursor` when given. */
const listFailed = (harness: Harness, cursor?: string) =>
  ask(harness, 'GET', `event-deliveries/failed${cursor ? `?cursor=${cursor}` : ''}`);

/** Retries the failed delivery `item`. */
const retry = (harness: Harness, item: string, cookie?: string) =>
  ask(harness, 'POST', `event-deliveries/failed/${encodeURIComponent(item)}/retry`, cookie);

const entries = (harness: Harness) =>
  harness.sql(
    'select activity, subject_kind, subject_id::text, details from audit_entries order by happened_at',
  );

/** The delivery line of `handler` for event `eventId`, and whether the event is finished. */
async function lineOf(harness: Harness, eventId: string, handler: string) {
  const [row] = await harness.sql(
    `select m.state, m.tries, m.next_try_at, m.finished_at, m.gave_up, e.finished_at as event_finished_at
     from event_done_marks m join events e on e.id = m.event_id
     where m.event_id = $1 and m.handler = $2`,
    [eventId, handler],
  );
  return row;
}

/** Installs plugin `name` straight in the database, on or off. */
async function install(harness: Harness, name: string, enabled: boolean): Promise<void> {
  await harness.sql(
    `insert into installed_plugins (organization_id, name, version, enabled, installed_by)
     values ($1, $2, '1.0.0', $3, $4)`,
    [harness.owner.organizationId, name, enabled, harness.owner.userId],
  );
}

interface FailedLine {
  handler: string;
  /** What the event is about: a document's id, or another subject. */
  about?: { kind: string; id: string };
  name?: string;
  error?: string;
  tries?: number;
  gaveUp?: boolean;
  /** When it failed, as SQL. */
  failedAt?: string;
  organizationId?: string;
}

/**
 * A finished event straight in the database, with one failed delivery line per `lines`; answers
 * its id. Each line failed at `failedAt` (now when not given) after `tries` tries.
 */
async function addFailedEvent(harness: Harness, ...lines: FailedLine[]): Promise<string> {
  const first = lines[0];
  const about = first?.about ?? { kind: 'document', id: randomUUID() };
  const [event] = await harness.sql(
    `insert into events (name, version, happened_at, organization_id, doer_kind, subject_kind, subject_id, data, read_at, finished_at)
     values ($1, 1, now(), $2, 'system', $3, $4, '{}', now(), now())
     returning id::text`,
    [
      first?.name ?? 'document.created',
      first?.organizationId ?? harness.owner.organizationId,
      about.kind,
      about.id,
    ],
  );
  const eventId = String(event?.id);
  for (const line of lines) {
    const tries = Array.from({ length: line.tries ?? 5 }, (_, n) => ({
      at: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(),
      error: line.error ?? 'It broke',
    }));
    await harness.sql(
      `insert into event_done_marks (event_id, handler, subject_id, state, finished_at, last_error, gave_up, tries)
       values ($1, $2, $3, 'failed', ${line.failedAt ?? 'now()'}, $4, $5, $6::jsonb)`,
      [
        eventId,
        line.handler,
        about.id,
        line.error ?? 'It broke',
        line.gaveUp ?? false,
        JSON.stringify(tries),
      ],
    );
  }
  return eventId;
}

describe('the failed event deliveries', () => {
  const folder = TestPluginsFolder.make();
  let harness: Harness;

  beforeAll(async () => {
    await folder.add('chores', { manifest: testManifest('chores') });
    await folder.add('lantern', { manifest: testManifest('lantern') });
    await folder.add('relic', { manifest: testManifest('relic', { paperstack: '>=99' }) });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
  });

  beforeEach(async () => {
    await harness.reset();
    await install(harness, 'chores', true);
    await install(harness, 'lantern', false);
    await install(harness, 'relic', true);
  });

  afterAll(async () => {
    await harness.api.close();
  });

  it('lists every handler’s failed deliveries newest first, 50 a page, each with its event, handler, document, error and tries', async () => {
    const [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    const [document] = await harness.sql('select title from documents where id = $1', [documentId]);
    for (let n = 0; n < 50; n++) {
      await addFailedEvent(harness, {
        handler: 'thumbnail',
        error: `Error ${String(n)}`,
        failedAt: `now() - interval '${String(60 - n)} minutes'`,
      });
    }
    const folderEvent = await addFailedEvent(harness, {
      handler: 'search-text',
      name: 'folder.created',
      about: { kind: 'folder', id: randomUUID() },
      failedAt: "now() - interval '5 minutes'",
    });
    const newest = await addFailedEvent(harness, {
      handler: 'plugin:chores',
      name: 'document.updated',
      about: { kind: 'document', id: documentId },
      error: 'Chores could not reach its server',
      tries: 1,
      gaveUp: true,
    });
    // Another organization's, a delivered one and one still waiting are never listed.
    const [other] = await harness.sql(
      "insert into organizations (name) values ('Elsewhere') returning id::text",
    );
    await addFailedEvent(harness, { handler: 'thumbnail', organizationId: String(other?.id) });
    await harness.sql(
      "update event_done_marks set state = 'done' where event_id = (select id from events order by id limit 1)",
    );

    const first = await listFailed(harness);
    expect(first.status).toBe(200);
    expect(first.body.total).toBe(51);
    const items = first.body.items as Record<string, unknown>[];
    expect(items).toHaveLength(50);
    expect(items[0]).toEqual({
      kind: 'delivery',
      id: `${newest}:plugin:chores`,
      eventId: newest,
      event: 'document.updated',
      handler: 'plugin:chores',
      pluginDisplayName: 'Chores',
      subjectKind: 'document',
      documentId,
      title: document?.title,
      reason: 'Chores could not reach its server',
      tries: 1,
      failedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/u) as unknown,
      gaveUp: true,
    });
    expect(items[1]).toMatchObject({
      eventId: folderEvent,
      event: 'folder.created',
      handler: 'search-text',
      pluginDisplayName: null,
      subjectKind: 'folder',
      documentId: null,
      title: null,
    });
    // A document event whose document is gone names no document.
    expect(items[2]).toMatchObject({ reason: 'Error 49', documentId: null, title: null });

    const second = await listFailed(harness, String(first.body.nextCursor));
    expect(second).toMatchObject({
      status: 200,
      body: { items: [{ reason: 'Error 1' }], nextCursor: null, total: 51 },
    });
    const queues = await ask(harness, 'GET', '');
    expect(queues.body.queues).toContainEqual({
      queue: 'event-deliveries',
      reachable: true,
      waiting: 0,
      running: null,
      failed: 51,
    });
  });

  it('retries a failed delivery: back to waiting with 5 fresh tries, gave-up cleared, its event unfinished again, recorded without an event', async () => {
    const documentId = randomUUID();
    const eventId = await addFailedEvent(
      harness,
      { handler: 'plugin:chores', about: { kind: 'document', id: documentId }, gaveUp: true },
      { handler: 'thumbnail', about: { kind: 'document', id: documentId } },
    );
    await emptyAuditLogKeepingEvents(harness);

    expect(await retry(harness, `${eventId}:plugin:chores`)).toEqual({ status: 204, body: {} });

    expect(await lineOf(harness, eventId, 'plugin:chores')).toEqual({
      state: 'waiting',
      tries: [],
      next_try_at: null,
      finished_at: null,
      gave_up: false,
      event_finished_at: null,
    });
    expect(await lineOf(harness, eventId, 'thumbnail')).toMatchObject({ state: 'failed' });
    expect(await entries(harness)).toEqual([
      {
        activity: 'event.delivery_retried',
        subject_kind: 'organization',
        subject_id: harness.owner.organizationId,
        details: {
          event: eventId,
          eventName: 'document.created',
          handler: 'plugin:chores',
          document: documentId,
        },
      },
    ]);
    expect(await harness.sql('select count(*)::int as events from events')).toEqual([
      { events: 1 },
    ]);
    expect((await listFailed(harness)).body).toMatchObject({
      items: [{ handler: 'thumbnail' }],
      total: 1,
    });
  });

  it('refuses a delivery for a plugin that is off, held off or not installed (delivery_plugin_off), leaving it failed', async () => {
    const lantern = await addFailedEvent(harness, { handler: 'plugin:lantern' });
    const relic = await addFailedEvent(harness, { handler: 'plugin:relic' });
    const gone = await addFailedEvent(harness, { handler: 'plugin:gone' });
    await emptyAuditLogKeepingEvents(harness);

    expect(await retry(harness, `${lantern}:plugin:lantern`)).toMatchObject({
      status: 409,
      body: {
        code: 'delivery_plugin_off',
        detail: 'Can’t retry: Lantern is off. Turn it on first.',
        plugin: { name: 'lantern', displayName: 'Lantern', standing: 'off' },
      },
    });
    expect(await retry(harness, `${relic}:plugin:relic`)).toMatchObject({
      status: 409,
      body: {
        code: 'delivery_plugin_off',
        plugin: { name: 'relic', displayName: 'Relic', standing: 'held_off' },
      },
    });
    expect(await retry(harness, `${gone}:plugin:gone`)).toMatchObject({
      status: 409,
      body: { code: 'delivery_plugin_off', plugin: { name: 'gone', standing: 'off' } },
    });
    for (const [eventId, handler] of [
      [lantern, 'plugin:lantern'],
      [relic, 'plugin:relic'],
      [gone, 'plugin:gone'],
    ] as const) {
      expect(await lineOf(harness, eventId, handler)).toMatchObject({ state: 'failed' });
    }
    expect(await entries(harness)).toEqual([]);
  });

  it('answers no_longer_failed for a delivery retried already, never failed, or not a delivery, and records nothing', async () => {
    const eventId = await addFailedEvent(harness, { handler: 'thumbnail' });
    expect((await retry(harness, `${eventId}:thumbnail`)).status).toBe(204);
    await emptyAuditLogKeepingEvents(harness);

    for (const item of [
      `${eventId}:thumbnail`,
      `${eventId}:search-text`,
      `${randomUUID()}:thumbnail`,
      'thumbnail-nothing',
      `${eventId}:`,
    ]) {
      expect(await retry(harness, item)).toMatchObject({
        status: 409,
        body: { code: 'no_longer_failed' },
      });
    }
    expect(await entries(harness)).toEqual([]);
  });

  it('retries every failed delivery at once, skipping those of plugins that aren’t on, and records one entry with the counts', async () => {
    const both = await addFailedEvent(
      harness,
      { handler: 'thumbnail' },
      { handler: 'plugin:chores' },
      { handler: 'plugin:lantern' },
    );
    const held = await addFailedEvent(harness, { handler: 'plugin:relic' });
    await emptyAuditLogKeepingEvents(harness);

    expect(await ask(harness, 'POST', 'event-deliveries/retry-failed')).toEqual({
      status: 200,
      body: { retried: 2, skipped: 2 },
    });
    expect(await lineOf(harness, both, 'thumbnail')).toMatchObject({ state: 'waiting' });
    expect(await lineOf(harness, both, 'plugin:chores')).toMatchObject({
      state: 'waiting',
      event_finished_at: null,
    });
    expect(await lineOf(harness, both, 'plugin:lantern')).toMatchObject({ state: 'failed' });
    expect(await lineOf(harness, held, 'plugin:relic')).toMatchObject({
      state: 'failed',
      event_finished_at: expect.any(Date) as unknown,
    });
    expect(await entries(harness)).toEqual([
      {
        activity: 'queue.failed_retried',
        subject_kind: 'organization',
        subject_id: harness.owner.organizationId,
        details: { queue: 'event-deliveries', retried: 2, skipped: 2 },
      },
    ]);
    expect(await harness.sql('select count(*)::int as events from events')).toEqual([
      { events: 2 },
    ]);
  });

  it('answers the Admin too, and refuses Members', async () => {
    const { organizationId } = harness.owner;
    const admin = await addPerson(harness.databaseUrl, organizationId, 'admin', {
      email: 'deliveries-admin@example.com',
    });
    const eventId = await addFailedEvent(harness, { handler: 'thumbnail' });
    const adminCookie = await signIn(harness.url, admin);
    expect((await retry(harness, `${eventId}:thumbnail`, adminCookie)).status).toBe(204);
    const member = await addPerson(harness.databaseUrl, organizationId, 'member', {
      email: 'deliveries-member@example.com',
    });
    const memberCookie = await signIn(harness.url, member);
    for (const [method, path] of [
      ['GET', 'event-deliveries/failed'],
      ['POST', `event-deliveries/failed/${eventId}:thumbnail/retry`],
      ['POST', 'event-deliveries/retry-failed'],
    ] as const) {
      expect(await ask(harness, method, path, memberCookie)).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
    }
  });
});

/** Removes every audit entry, keeping the events (and their lines) the test made. */
async function emptyAuditLogKeepingEvents(harness: Harness): Promise<void> {
  await queryTestDatabase(
    harness.databaseUrl,
    "begin; set local paperstack.audit_cleanup = 'on'; delete from audit_entries; commit;",
  );
}

describe('a retried delivery, in the worker', () => {
  let harness: Harness;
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

  const startWorker = async (handler: StandInHandler) => {
    const worker = await startTestWorker({
      ...harness,
      takesNoJobs: true,
      handlers: [handler],
      deliveryTimings: shortDeliveryTimings(),
    });
    workers.push(worker);
    return worker;
  };

  /** Renames document `documentId` to `Title <n>`, which sends `document.updated`; answers its event's id. */
  const rename = async (documentId: string, n: number): Promise<string> => {
    await harness.api.get(Database).db.transaction((tx) =>
      harness.api.get(AuditRecorder).record(tx, bySystem(harness.owner.organizationId), {
        activity: 'document.edited',
        subject: { kind: 'document', id: documentId, name: `Title ${String(n)}` },
        details: { title: { from: `Title ${String(n - 1)}`, to: `Title ${String(n)}` } },
        event: {
          changes: { title: { from: `Title ${String(n - 1)}`, to: `Title ${String(n)}` } },
        },
      }),
    );
    const [event] = await harness.sql('select id::text from events order by id desc limit 1');
    return String(event?.id);
  };

  /** What `handler` received, as titles. */
  const titles = (handler: StandInHandler) =>
    handler.received.map((event) => {
      const { changes } = event.data as { changes: { title: { to: string } } };
      return changes.title.to;
    });

  const waitUntil = (check: () => unknown) => vi.waitFor(check, { timeout: 10_000, interval: 20 });

  /** A handler that gives up on "Title 1" while `broken`. */
  const flaky = (broken: () => boolean) =>
    new StandInHandler('flaky', ['document.updated'], (event) => {
      const { changes } = event.data as { changes: { title: { to: string } } };
      return broken() && changes.title.to === 'Title 1'
        ? Promise.reject(new HandlerGaveUp('Not today'))
        : Promise.resolve();
    });

  it('goes ahead of newer events of its document still waiting for that handler, after those delivered', async () => {
    const documentId = randomUUID();
    const before = flaky(() => true);
    const worker = await startWorker(before);
    const failed = await rename(documentId, 1);
    await rename(documentId, 2);
    await waitUntil(async () => {
      expect(titles(before)).toEqual(['Title 2']);
      expect(await lineOf(harness, failed, 'flaky')).toMatchObject({ state: 'failed' });
    });
    await worker.close();
    workers = [];
    // A newer event still waiting for the handler when the failed one is retried.
    const waiting = await rename(documentId, 3);
    await harness.sql(
      "insert into event_done_marks (event_id, handler, subject_id, state) values ($1, 'flaky', $2, 'waiting')",
      [waiting, documentId],
    );
    await harness.sql('update events set read_at = now() where id = $1', [waiting]);

    expect((await retry(harness, `${failed}:flaky`)).status).toBe(204);
    const after = flaky(() => false);
    await startWorker(after);

    await waitUntil(() => {
      expect(titles(after)).toEqual(['Title 1', 'Title 3']);
    });
    await waitUntil(async () => {
      expect(await lineOf(harness, failed, 'flaky')).toMatchObject({
        state: 'done',
        event_finished_at: expect.any(Date) as unknown,
      });
    });
  });

  it('wakes a running worker, which delivers it at once', async () => {
    let broken = true;
    const handler = flaky(() => broken);
    await startWorker(handler);
    const failed = await rename(randomUUID(), 1);
    await waitUntil(async () => {
      expect(await lineOf(harness, failed, 'flaky')).toMatchObject({ state: 'failed' });
    });
    broken = false;

    expect((await retry(harness, `${failed}:flaky`)).status).toBe(204);

    await waitUntil(() => {
      expect(titles(handler)).toEqual(['Title 1']);
    });
  });
});
