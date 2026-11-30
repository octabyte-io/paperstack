import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAuditLog, readEntry } from '../testing/audit.js';
import { callApi } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// Sara (the Owner, Ann Lee here) uploads "Invoice March", adds a newer file and restores the first:
// each file change's audit entry shows the event it sent.
describe('uploads and new versions send document.created and version.created', () => {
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

  /** The id of version `number` of document `id`: version ids are not part of the api. */
  async function versionId(id: string, number: number): Promise<string> {
    const [row] = await harness.sql(
      'select id::text from document_versions where document_id = $1 and version_number = $2',
      [id, number],
    );
    return String(row?.id);
  }

  /** The newest entry of `activity`, as the single entry answer gives it. */
  async function newest(activity: string) {
    const entries = await readAuditLog(harness.url, harness.cookie, `activity=${activity}`);
    return readEntry(harness.url, harness.cookie, entries[0]?.id ?? '');
  }

  const eventNames = async () =>
    (await harness.sql('select name from events order by id')).map(({ name }) => name);

  it('uploading writes one document.created naming the first version and the top', async () => {
    const id = await upload();

    const entry = await newest('document.uploaded');
    expect(entry.event).toEqual({
      kept: true,
      id: expect.any(String) as unknown,
      name: 'document.created',
      version: 1,
      happenedAt: entry.happenedAt,
      organizationId: harness.owner.organizationId,
      doer: { kind: 'person', userId: harness.owner.userId, pluginName: null },
      subject: { kind: 'document', id },
      auditEntryId: entry.id,
      data: { versionId: await versionId(id, 1), folderId: null },
      status: 'waiting',
      savedAt: entry.happenedAt,
      finishedAt: null,
      keptUntil: null,
      handlers: [],
    });
    expect(await eventNames()).toEqual(['document.created']);
  });

  it('uploading into a folder names the folder', async () => {
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Invoices',
      parentId: null,
    });
    const folderId = (JSON.parse(made.text) as { id: string }).id;

    const id = await upload(`?folder=${folderId}`);

    expect((await newest('document.uploaded')).event).toMatchObject({
      name: 'document.created',
      data: { versionId: await versionId(id, 1), folderId },
    });
  });

  it('adding a version writes one version.created and no document.updated', async () => {
    const id = await upload();

    const added = await harness.addVersion(id, [
      filePart('Invoice March final.pdf', realPdf(2048)),
    ]);
    expect(added.status).toBe(201);

    const entry = await newest('version.added');
    expect(entry.event).toMatchObject({
      kept: true,
      name: 'version.created',
      version: 1,
      happenedAt: entry.happenedAt,
      subject: { kind: 'document', id },
      auditEntryId: entry.id,
      data: { versionId: await versionId(id, 2), restoredFromVersionId: null },
    });
    expect(await eventNames()).toEqual(['document.created', 'version.created']);
  });

  it('restoring a version writes one version.created naming the version it came from', async () => {
    const id = await upload();
    await harness.addVersion(id, [filePart('Invoice March final.pdf', realPdf(2048))]);

    const restored = await harness.restoreVersion(id, 1);
    expect(restored.status).toBe(201);

    const entry = await newest('version.restored');
    expect(entry.event).toMatchObject({
      name: 'version.created',
      auditEntryId: entry.id,
      data: { versionId: await versionId(id, 3), restoredFromVersionId: await versionId(id, 1) },
    });
    expect(await eventNames()).toEqual(['document.created', 'version.created', 'version.created']);
  });

  it('downloading a document or a version writes no event', async () => {
    const id = await upload();
    for (const path of [`/documents/${id}/download`, `/documents/${id}/versions/1/download`]) {
      const download = await fetch(`${harness.url}/api/v1${path}`, {
        headers: { cookie: harness.cookie },
      });
      expect(download.status).toBe(200);
      await download.arrayBuffer();
    }

    expect((await newest('document.downloaded')).event).toBeNull();
    expect((await newest('version.downloaded')).event).toBeNull();
    expect(await eventNames()).toEqual(['document.created']);
  });
});
