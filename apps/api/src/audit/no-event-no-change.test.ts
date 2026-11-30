import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Activity } from './activities.js';
import type { AuditRecorder } from './recorder.js';
import { eventOfActivity } from '../events/activity-events.js';
import { eventCatalogue } from '../events/event-shapes.js';
import {
  FailingEventRecorder,
  NameLeakingRecorder,
  readAuditLog,
  RecorderWithEvents,
} from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

/** Every activity that sends an event naming `document.renamed`, an event with no shape. */
const shapelessEvents = Object.fromEntries(
  Object.entries(eventOfActivity).map(([activity, name]) => [activity, name && 'document.renamed']),
) as Record<Activity, string | null>;

// No event, no change (next to "no entry, no change"): when a change's event can't be saved, the
// change and its audit entry don't happen either.
describe.each([
  ['whose event cannot be saved', () => new FailingEventRecorder(), 'disk full'],
  ['whose event data breaks its shape', () => new NameLeakingRecorder(), 'Unrecognized key'],
  [
    'whose event has no shape',
    () => new RecorderWithEvents(eventCatalogue, shapelessEvents),
    'document.renamed has no shape',
  ],
] as [string, () => AuditRecorder, string][])('a change %s', (_, recorder, realError) => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ recorder: recorder(), logger });
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Expects a 500 answer that names nothing of the real error, and that error in the api log. */
  function expectFailed(response: { status: number; text: string }): void {
    expect(response.status).toBe(500);
    expect(JSON.parse(response.text)).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'internal_error',
      detail: expect.any(String) as unknown,
      requestId: expect.any(String) as unknown,
    });
    expect(response.text).not.toContain(realError);
    expect(logger.at('error').join('\n')).toContain(realError);
  }

  it('a rename answers 500, leaves the title, writes no entry and no event', async () => {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);

    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Invoice April' }),
    });

    expectFailed({ status: response.status, text: await response.text() });
    expect(await harness.sql('select title from documents')).toEqual([
      { title: 'Document now #1' },
    ]);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=document.edited')).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('a bulk tag on 3 documents answers 500, tags none, writes no entry and no event', async () => {
    const ids = await addDocuments(harness.databaseUrl, harness.owner, 3);
    const [tag] = await harness.sql(
      `insert into tags (organization_id, name, color, created_by)
       values ($1, 'Paid', 'green', $2) returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );

    const response = await fetch(`${harness.url}/api/v1/documents/tags`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ documentIds: ids, add: [tag?.id] }),
    });

    expectFailed({ status: response.status, text: await response.text() });
    expect(await harness.sql('select tag_id from document_tags')).toEqual([]);
    expect(
      await readAuditLog(harness.url, harness.cookie, 'activity=document.tags_changed_in_bulk'),
    ).toEqual([]);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=document.tag_added')).toEqual(
      [],
    );
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('trashing answers 500, leaves the document in place, writes no entry and no event', async () => {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);

    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });

    expectFailed({ status: response.status, text: await response.text() });
    expect(await harness.sql('select deleted_at from documents where id = $1', [id])).toEqual([
      { deleted_at: null },
    ]);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=document.trashed')).toEqual(
      [],
    );
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('deleting "Finance" holding "Invoices" holding "2026" answers 500 and leaves the whole tree', async () => {
    const folder = async (name: string, parentId: string | null) => {
      const [row] = await harness.sql(
        `insert into folders (organization_id, parent_id, name, created_by)
         values ($1, $2, $3, $4) returning id::text`,
        [harness.owner.organizationId, parentId, name, harness.owner.userId],
      );
      return String(row?.id);
    };
    const finance = await folder('Finance', null);
    const invoices = await folder('Invoices', finance);
    const year = await folder('2026', invoices);
    const tree = [finance, invoices, year].sort();

    const response = await fetch(`${harness.url}/api/v1/folders/${finance}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });

    expectFailed({ status: response.status, text: await response.text() });
    expect(
      (
        await harness.sql('select id::text from folders where id = any($1::uuid[]) order by id', [
          tree,
        ])
      ).map(({ id }) => id),
    ).toEqual(tree);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=folder.deleted')).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('deleting "Department" with its options Finance and Sales answers 500 and leaves all three', async () => {
    const [field] = await harness.sql(
      `insert into fields (organization_id, name, type, position, created_by)
       values ($1, 'Department', 'select', 1, $2) returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    const department = String(field?.id);
    await harness.sql(
      `insert into field_options (field_id, name, color, position)
       values ($1, 'Finance', 'blue', 1), ($1, 'Sales', 'green', 2)`,
      [department],
    );

    const response = await fetch(`${harness.url}/api/v1/fields/${department}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });

    expectFailed({ status: response.status, text: await response.text() });
    expect(await harness.sql('select name from fields where id = $1', [department])).toEqual([
      { name: 'Department' },
    ]);
    expect(
      await harness.sql('select name from field_options where field_id = $1 order by position', [
        department,
      ]),
    ).toEqual([{ name: 'Finance' }, { name: 'Sales' }]);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=field.deleted')).toEqual([]);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=option.deleted')).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('an upload answers 500, leaves no document, no stored file, no entry and no event', async () => {
    const uploaded = await harness.upload([filePart('Invoice March.pdf', realPdf(1024))]);

    expectFailed({ status: uploaded.status, text: JSON.stringify(uploaded.body) });
    expect(await harness.sql("select id from documents where title = 'Invoice March'")).toEqual([]);
    expect(await harness.storedKeys()).toEqual([]);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=document.uploaded')).toEqual(
      [],
    );
    expect(await harness.sql('select id from events')).toEqual([]);
  });
});
