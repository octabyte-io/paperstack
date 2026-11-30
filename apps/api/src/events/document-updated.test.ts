import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAuditLog, readEntry } from '../testing/audit.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// Sara (the Owner, Ann Lee here) uploads "Invoice March" and renames it "Invoice April": the
// rename's audit entry shows the `document.updated` event it sent.
describe('editing a document sends document.updated', () => {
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

  async function upload(): Promise<string> {
    const answer = await harness.upload([filePart('Invoice March.pdf', realPdf(1024))]);
    return String(answer.body.id);
  }

  async function edit(id: string, body: object): Promise<number> {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    await response.arrayBuffer();
    return response.status;
  }

  /** The newest entry of `activity`, as the single entry answer gives it. */
  async function newest(activity: string) {
    const entries = await readAuditLog(harness.url, harness.cookie, `activity=${activity}`);
    return readEntry(harness.url, harness.cookie, entries[0]?.id ?? '');
  }

  it('renaming writes one document.updated holding only the title, waiting to be delivered', async () => {
    const id = await upload();

    expect(await edit(id, { title: 'Invoice April' })).toBe(200);

    const entry = await newest('document.edited');
    expect(entry.event).toEqual({
      kept: true,
      id: expect.any(String) as unknown,
      name: 'document.updated',
      version: 1,
      happenedAt: entry.happenedAt,
      organizationId: harness.owner.organizationId,
      doer: { kind: 'person', userId: harness.owner.userId, pluginName: null },
      subject: { kind: 'document', id },
      auditEntryId: entry.id,
      data: { changes: { title: { from: 'Invoice March', to: 'Invoice April' } } },
      status: 'waiting',
      savedAt: entry.happenedAt,
      finishedAt: null,
      keptUntil: null,
      handlers: [],
    });
  });

  it('carries the file name and the whole description as { from, to }, and nothing unchanged', async () => {
    const id = await upload();
    await edit(id, { description: 'Paid by card' });

    await edit(id, {
      title: 'Invoice March',
      fileName: 'invoice-march.pdf',
      description: 'Paid by bank transfer',
    });

    expect((await newest('document.edited')).event).toMatchObject({
      data: {
        changes: {
          fileName: { from: 'Invoice March.pdf', to: 'invoice-march.pdf' },
          description: { from: 'Paid by card', to: 'Paid by bank transfer' },
        },
      },
    });
  });

  it('a save that changes nothing, and a move alone, send no document.updated', async () => {
    const id = await upload();

    await edit(id, { title: 'Invoice March' });
    await edit(id, { folderId: null });

    expect(await harness.sql("select id from events where name = 'document.updated'")).toEqual([]);
  });

  it('once its event is no longer kept, the entry still names the event it sent', async () => {
    const id = await upload();
    await edit(id, { title: 'Invoice April' });

    // As the sweep of finished events does, 30 days after delivery.
    await harness.sql('delete from events');

    expect((await newest('document.edited')).event).toEqual({
      kept: false,
      name: 'document.updated',
    });
  });

  it('a download sends no event: its entry answers event null', async () => {
    const id = await upload();
    const download = await fetch(`${harness.url}/api/v1/documents/${id}/download`, {
      headers: { cookie: harness.cookie },
    });
    await download.arrayBuffer();

    expect((await newest('document.downloaded')).event).toBeNull();
  });

  it('a second rename sends its own event and leaves the first as it was', async () => {
    const id = await upload();
    await edit(id, { title: 'Invoice April' });
    const first = (await newest('document.edited')).event;

    await edit(id, { title: 'Invoice May' });

    const entries = await readAuditLog(harness.url, harness.cookie, 'activity=document.edited');
    const events = await Promise.all(
      entries.map(
        async ({ id: entryId }) => (await readEntry(harness.url, harness.cookie, entryId)).event,
      ),
    );
    expect(events).toEqual([
      expect.objectContaining({
        data: { changes: { title: { from: 'Invoice April', to: 'Invoice May' } } },
      }),
      first,
    ]);
  });
});
