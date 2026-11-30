import type { INestApplication } from '@nestjs/common';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { emptyAuditLogSql, readAuditLog, readEntry } from '../testing/audit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addOwner } from '../testing/users.js';

const now = new Date('2026-05-04T10:00:00.000Z');

describe('sweeping finished events older than 30 days', () => {
  let database: TestDatabase;
  let organizationId: string;
  let api: INestApplication | undefined;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    ({ organizationId } = await addOwner(database.getConnectionUri()));
  });

  beforeEach(async () => {
    await api?.close();
    api = undefined;
    await sql(emptyAuditLogSql);
  });

  afterAll(async () => {
    await api?.close();
    await database.stop();
  });

  /**
   * Adds `count` events about the document named `subject`, saved on 2020-01-01, straight into the
   * database: finished at `finishedAt` (empty while some handler still has it to do), with a done
   * mark per handler in `marks` (handler → state).
   */
  async function addEvents(
    subject: string,
    finishedAt: string | null,
    marks: Record<string, string> = {},
    count = 1,
  ): Promise<void> {
    await sql(`with added as (
        insert into events (name, version, happened_at, organization_id, doer_kind, subject_kind,
          subject_id, data, read_at, finished_at)
        select 'document.trashed', 1, '2020-01-01T00:00:00Z', '${organizationId}', 'system',
          'document', '${subject}', '{}', '2020-01-01T00:00:00Z',
          ${finishedAt === null ? 'null' : `'${finishedAt}'`}
        from generate_series(1, ${String(count)})
        returning id, subject_id)
      , marked as (
        insert into event_done_marks (event_id, handler, subject_id, state)
        select added.id, mark.handler, added.subject_id, mark.state
        from added, jsonb_each_text('${JSON.stringify(marks)}') as mark(handler, state)
        returning event_id)
      select count(*) from added`);
  }

  /** Starts the api with its clock at `now`; it sweeps once at start. */
  async function startApiNow(logger = new RecordingLogger()) {
    const clock = new TestClock();
    clock.set(now);
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      logger,
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    return logger;
  }

  /** The documents still having events, each with its events' done marks (handler: state). */
  const kept = async () =>
    (
      await sql(`select e.subject_id, coalesce(string_agg(m.handler || ': ' || m.state, ', '
          order by m.handler), '') as marks
        from events e left join event_done_marks m on m.event_id = e.id
        group by e.subject_id order by e.subject_id`)
    ).map((row) => `${String(row.subject_id)} (${String(row.marks)})`);

  it('deletes finished events older than 30 days with their done marks, keeping the one exactly on the line', async () => {
    await addEvents('a moment too old', '2026-04-04T09:59:59.999Z', {
      thumbnail: 'done',
      'search-text': 'failed',
    });
    await addEvents('exactly on the line', '2026-04-04T10:00:00.000Z', { thumbnail: 'done' });
    await addEvents('yesterday', '2026-05-03T10:00:00Z', { thumbnail: 'failed' });

    await startApiNow();

    expect(await kept()).toEqual([
      'exactly on the line (thumbnail: done)',
      'yesterday (thumbnail: failed)',
    ]);
    expect(await sql('select count(*)::int as count from event_done_marks')).toEqual([
      { count: 2 },
    ]);
  });

  it('keeps events some handler still has to do, however old', async () => {
    await addEvents('never read', null);
    await addEvents('waiting', null, { thumbnail: 'done', 'search-text': 'waiting' });
    await addEvents('trying again', null, { thumbnail: 'trying_again' });

    await startApiNow();

    expect(await kept()).toEqual([
      'never read ()',
      'trying again (thumbnail: trying_again)',
      'waiting (search-text: waiting, thumbnail: done)',
    ]);
  });

  it('deletes more old finished events than one batch holds, logging the count and recording nothing', async () => {
    await addEvents('old', '2026-01-01T00:00:00Z', { thumbnail: 'done' }, 25_000);
    await addEvents('recent', '2026-05-01T00:00:00Z', { thumbnail: 'done' });
    const entriesBefore = await sql('select count(*)::int as count from audit_entries');

    const logger = await startApiNow();

    expect(await kept()).toEqual(['recent (thumbnail: done)']);
    expect(await sql('select count(*)::int as count from event_done_marks')).toEqual([
      { count: 1 },
    ]);
    expect(logger.at('log')).toContainEqual('Deleted 25000 finished events older than 30 days');
    expect(await sql('select count(*)::int as count from audit_entries')).toEqual(entriesBefore);
  });
});

// Sara (the Owner, Ann Lee here) uploads "Invoice March" and renames it "Invoice April". The
// events those changes sent, the audit entries that sent them and the document live apart: one
// clean-up never deletes another's rows.
describe('events, audit entries and documents are cleaned up apart', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let api: INestApplication | undefined;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await api?.close();
    api = undefined;
    await harness.reset();
  });

  afterAll(async () => {
    await api?.close();
    await harness.stop();
  });

  /** Sara's world: "Invoice March" uploaded and renamed "Invoice April". Answers its id. */
  async function uploadAndRename(): Promise<string> {
    const answer = await harness.upload([filePart('Invoice March.pdf', realPdf(1024))]);
    const id = String(answer.body.id);
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Invoice April' }),
    });
    expect(response.status).toBe(200);
    return id;
  }

  /** Starts a second api on the same database with its clock at `at`; it sweeps once at start. */
  async function sweepAt(at: Date, env: NodeJS.ProcessEnv = {}): Promise<void> {
    const clock = new TestClock();
    clock.set(at);
    api = await startApi(testApiEnv(harness.databaseUrl, env), {
      logger: new RecordingLogger(),
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
  }

  /** Sends `method` to `path` as Sara, answering the status. */
  async function send(method: string, path: string): Promise<number> {
    const response = await fetch(`${harness.url}${path}`, {
      method,
      headers: { cookie: harness.cookie },
    });
    await response.arrayBuffer();
    return response.status;
  }

  const eventIds = async () =>
    (await harness.sql('select id from events order by id')).map((row) => String(row.id));

  it('once its event is swept, the entry answers { kept: false, name }, and the entry and document stay', async () => {
    const id = await uploadAndRename();
    const entriesBefore = await readAuditLog(harness.url, harness.cookie);
    // Delivered to every handler long ago.
    await harness.sql(
      "update events set read_at = '2026-01-01T00:00:00Z', finished_at = '2026-01-01T00:00:00Z'",
    );

    await sweepAt(new Date('2026-05-04T10:00:00Z'));

    expect(await eventIds()).toEqual([]);
    expect(await readAuditLog(harness.url, harness.cookie)).toEqual(entriesBefore);
    const [rename] = await readAuditLog(harness.url, harness.cookie, 'activity=document.edited');
    expect((await readEntry(harness.url, harness.cookie, rename?.id ?? '')).event).toEqual({
      kept: false,
      name: 'document.updated',
    });
    expect(await send('GET', `/api/v1/documents/${id}`)).toBe(200);
  });

  it('the audit sweep (AUDIT_LOG_KEEP_DAYS) never touches events', async () => {
    await uploadAndRename();
    const before = await eventIds();

    // Two days on, with entries kept one day: every entry goes. No handler has had the events yet.
    await sweepAt(new Date(Date.now() + 2 * day), { AUDIT_LOG_KEEP_DAYS: '1' });

    expect(await harness.sql('select count(*)::int as count from audit_entries')).toEqual([
      { count: 0 },
    ]);
    expect(before).not.toEqual([]);
    expect(await eventIds()).toEqual(before);
  });

  it('deleting a document for good never touches its events', async () => {
    const id = await uploadAndRename();

    expect(await send('DELETE', `/api/v1/documents/${id}`)).toBe(204);
    const before = await eventIds();
    expect(await send('DELETE', `/api/v1/trash/${id}`)).toBe(204);

    expect(before).not.toEqual([]);
    expect(await eventIds()).toEqual(expect.arrayContaining(before));
  });
});
