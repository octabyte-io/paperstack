import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAuditLog, readEntry } from '../testing/audit.js';
import { callApi } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// Sara (the Owner, Ann Lee here) trashes "Invoice March", restores it, then deletes it for good:
// each change's audit entry shows the event it sent. Bulk work sends one event per document it
// started; emptying the trash none for itself, a deleted folder its own folder.deleted.
describe('trashing, restoring and deleting for good send their document events', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  async function upload(query = ''): Promise<string> {
    const answer = await harness.upload([filePart('Invoice March.pdf', realPdf(1024))], query);
    expect(answer.status).toBe(201);
    return String(answer.body.id);
  }

  async function call(method: string, path: string, body?: unknown): Promise<void> {
    const answer = await callApi(harness.url, harness.cookie, method, `/api/v1${path}`, body);
    expect(answer.status).toBe(204);
  }

  async function makeFolder(name: string): Promise<string> {
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId: null,
    });
    return (JSON.parse(made.text) as { id: string }).id;
  }

  /** The newest entry of `activity`, as the single entry answer gives it. */
  async function newest(activity: string) {
    const entries = await readAuditLog(harness.url, harness.cookie, `activity=${activity}`);
    return readEntry(harness.url, harness.cookie, entries[0]?.id ?? '');
  }

  /** The starting entry of `activity`, and the entries it started, as the single entry answer gives them. */
  async function bulk(activity: string) {
    const starter = await newest(activity);
    const started = await readAuditLog(harness.url, harness.cookie, `causedBy=${starter.id}`);
    return {
      starter,
      started: await Promise.all(
        started.map(({ id }) => readEntry(harness.url, harness.cookie, id)),
      ),
    };
  }

  /** The events `entries` sent, in the order of their subjects' ids. */
  const sortedEvents = (entries: { subject: { id: string }; event: unknown }[]) =>
    [...entries].sort((a, b) => a.subject.id.localeCompare(b.subject.id)).map(({ event }) => event);

  /** Each event saved, as its name and subject id, oldest first. */
  const savedEvents = async () =>
    harness.sql('select name, subject_id from events order by happened_at, id');

  it('trashing writes one document.trashed with no data', async () => {
    const id = await upload();

    await call('DELETE', `/documents/${id}`);

    const entry = await newest('document.trashed');
    expect(entry.event).toMatchObject({
      kept: true,
      name: 'document.trashed',
      version: 1,
      happenedAt: entry.happenedAt,
      organizationId: harness.owner.organizationId,
      doer: { kind: 'person', userId: harness.owner.userId },
      subject: { kind: 'document', id },
      auditEntryId: entry.id,
      data: {},
    });
  });

  it('restoring writes one document.restored naming the folder it lands in', async () => {
    const folderId = await makeFolder('Invoices');
    const id = await upload(`?folder=${folderId}`);
    await call('DELETE', `/documents/${id}`);

    await call('POST', `/trash/${id}/restore`);

    const entry = await newest('document.restored');
    expect(entry.event).toMatchObject({
      name: 'document.restored',
      version: 1,
      subject: { kind: 'document', id },
      auditEntryId: entry.id,
      data: { folderId },
    });
  });

  it('restoring a document whose folder is gone names the top', async () => {
    const folderId = await makeFolder('Invoices');
    const id = await upload(`?folder=${folderId}`);
    await call('DELETE', `/folders/${folderId}`);

    await call('POST', `/trash/${id}/restore`);

    expect((await newest('document.restored')).event).toMatchObject({
      name: 'document.restored',
      data: { folderId: null },
    });
  });

  it('deleting for good writes one document.deleted with no data, keeping earlier events', async () => {
    const id = await upload();
    await call('DELETE', `/documents/${id}`);

    await call('DELETE', `/trash/${id}`);

    const entry = await newest('document.deleted_for_good');
    expect(entry.event).toMatchObject({
      name: 'document.deleted',
      version: 1,
      doer: { kind: 'person', userId: harness.owner.userId },
      subject: { kind: 'document', id },
      auditEntryId: entry.id,
      data: {},
    });
    expect(await savedEvents()).toEqual([
      { name: 'document.created', subject_id: id },
      { name: 'document.trashed', subject_id: id },
      { name: 'document.deleted', subject_id: id },
    ]);
  });

  it('emptying the trash writes one document.deleted per document and none for itself', async () => {
    const ids = [await upload(), await upload()];
    for (const id of ids) await call('DELETE', `/documents/${id}`);

    await call('DELETE', '/trash');

    const { starter, started } = await bulk('trash.emptied');
    expect(starter.event).toBeNull();
    expect(sortedEvents(started)).toMatchObject(
      ids
        .sort()
        .map((id) => ({ name: 'document.deleted', subject: { kind: 'document', id }, data: {} })),
    );
    for (const { id, event } of started) expect(event).toMatchObject({ auditEntryId: id });
  });

  it('deleting a folder writes one document.trashed per document next to its own folder.deleted', async () => {
    const folderId = await makeFolder('Invoices');
    const ids = [await upload(`?folder=${folderId}`), await upload(`?folder=${folderId}`)];

    await call('DELETE', `/folders/${folderId}`);

    const { starter, started } = await bulk('folder.deleted');
    expect(starter.event).toMatchObject({ name: 'folder.deleted', subject: { id: folderId } });
    expect(sortedEvents(started)).toMatchObject(
      ids
        .sort()
        .map((id) => ({ name: 'document.trashed', subject: { kind: 'document', id }, data: {} })),
    );
    for (const { id, event } of started) expect(event).toMatchObject({ auditEntryId: id });
  });
});
