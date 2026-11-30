import { request as httpRequest } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { realPdf } from '@paperstack/config/test-files';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog, readAuditLog } from '../testing/audit.js';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('DELETE /api/v1/folders/:id', () => {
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

  /** Makes a folder as the owner and answers its id. */
  async function made(name: string, parentId: string | null = null): Promise<string> {
    const response = await fetch(`${harness.url}/api/v1/folders`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, parentId }),
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { id: string }).id;
  }

  /** Adds `count` of the owner's documents straight into `folderId` (the top when `null`). */
  async function documentsIn(folderId: string | null, count: number): Promise<string[]> {
    const ids = await addDocuments(harness.databaseUrl, harness.owner, count);
    await harness.sql(`update documents set folder_id = $1 where id = any($2::uuid[])`, [
      folderId,
      ids,
    ]);
    return ids;
  }

  /** Deletes folder `id` as the signed-in owner (or as `cookie` says). */
  async function remove(id: string, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/folders/${id}`, {
      method: 'DELETE',
      headers: { cookie },
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as unknown };
  }

  /** The names of every folder of the organization, as the owner sees the list. */
  async function folderNames(): Promise<string[]> {
    const response = await fetch(`${harness.url}/api/v1/folders`, {
      headers: { cookie: harness.cookie },
    });
    return ((await response.json()) as { items: { name: string }[] }).items.map((f) => f.name);
  }

  /** The ids in the organization's trash, sorted. */
  async function trashed(): Promise<string[]> {
    const response = await fetch(`${harness.url}/api/v1/trash`, {
      headers: { cookie: harness.cookie },
    });
    return ((await response.json()) as { items: { id: string }[] }).items.map((d) => d.id).sort();
  }

  it('removes the folder and its whole subtree and trashes every document at any depth', async () => {
    const taxes = await made('Taxes');
    const year = await made('2026', taxes);
    const receipts = await made('Receipts', year);
    const keep = await made('Keep');
    const inside = [
      ...(await documentsIn(taxes, 2)),
      ...(await documentsIn(year, 1)),
      ...(await documentsIn(receipts, 3)),
    ];
    await documentsIn(keep, 1);
    await documentsIn(null, 1);

    expect(await remove(taxes)).toEqual({ status: 204, body: {} });

    expect(await folderNames()).toEqual(['Keep']);
    expect(await trashed()).toEqual([...inside].sort());
  });

  it('records folder.deleted starting one folder.deleted per folder and one document.trashed per document inside, at any depth', async () => {
    const clients = await made('Clients');
    const taxes = await made('Taxes', clients);
    const year = await made('2026', taxes);
    const inside = [...(await documentsIn(taxes, 2)), ...(await documentsIn(year, 1))];
    await documentsIn(clients, 1);
    await emptyAuditLog(harness.databaseUrl);

    await remove(taxes);

    // The main list folds the started entries under their starter.
    const log = await readAuditLog(harness.url, harness.cookie);
    expect(log.map(({ activity }) => activity)).toEqual(['folder.deleted']);
    const deleted = log[0];
    const started = await readAuditLog(
      harness.url,
      harness.cookie,
      `causedBy=${deleted?.id ?? ''}`,
    );
    expect(deleted).toMatchObject({
      subject: { kind: 'folder', id: taxes, name: 'Taxes' },
      details: { folder: 'Clients' },
      causedBy: null,
      startedCount: 4,
      doer: { kind: 'person', userId: harness.owner.userId },
    });
    const [folderEntries, documentEntries] = [
      started.filter(({ activity }) => activity === 'folder.deleted'),
      started.filter(({ activity }) => activity !== 'folder.deleted'),
    ];
    expect(folderEntries).toMatchObject([
      {
        subject: { kind: 'folder', id: year, name: '2026' },
        details: { folder: 'Taxes' },
        causedBy: deleted?.id,
        happenedAt: deleted?.happenedAt,
      },
    ]);
    expect(documentEntries.map(({ subject }) => subject.id).sort()).toEqual([...inside].sort());
    for (const entry of documentEntries) {
      expect(entry).toMatchObject({
        activity: 'document.trashed',
        subject: { kind: 'document', name: expect.stringMatching(/^Document now #/u) as unknown },
        details: {},
        causedBy: deleted?.id,
        happenedAt: deleted?.happenedAt,
      });
    }
  });

  it('records an empty folder.deleted, starting nothing, for a folder with no documents', async () => {
    const taxes = await made('Taxes');
    await emptyAuditLog(harness.databaseUrl);

    await remove(taxes);

    expect(await readAuditLog(harness.url, harness.cookie)).toMatchObject([
      {
        activity: 'folder.deleted',
        subject: { kind: 'folder', id: taxes, name: 'Taxes' },
        details: { folder: null },
        startedCount: 0,
      },
    ]);
  });

  /** Calls `path` under `/api/v1` as the owner with `method`, answering the status and body. */
  async function call(method: string, path: string) {
    const response = await fetch(`${harness.url}/api/v1${path}`, {
      method,
      headers: { cookie: harness.cookie },
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as unknown };
  }

  /** The folder a document in use sits in, by its id (`null` at the top). */
  async function folderIdOf(documentId: string): Promise<string | null> {
    const { body } = await call('GET', `/documents/${documentId}`);
    return (body as { folder: { id: string } | null }).folder?.id ?? null;
  }

  it('answers 404 folder_not_found once the folder is gone', async () => {
    const taxes = await made('Taxes');
    await remove(taxes);

    expect(await remove(taxes)).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
  });

  it.each([
    ['an unknown', () => Promise.resolve('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')],
    ['a malformed', () => Promise.resolve('not-a-folder')],
    [
      "another organization's",
      async () => {
        const other = await addOtherOrganization(harness.databaseUrl);
        const [row] = await harness.sql(
          `insert into folders (organization_id, name, created_by) values ($1, 'Theirs', $2)
           returning id::text`,
          [other.organizationId, other.userId],
        );
        return String(row?.id);
      },
    ],
  ])('answers 404 folder_not_found for %s folder', async (_, idOf) => {
    const id = await idOf();
    const before = await harness.sql('select id from folders order by id');

    expect(await remove(id)).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
    expect(await harness.sql('select id from folders order by id')).toEqual(before);
  });

  it.each(['member', 'viewer'] as const)(
    'answers a %s with 403 not_allowed, changing nothing',
    async (role) => {
      const taxes = await made('Taxes');
      await made('2026', taxes);
      const inside = await documentsIn(taxes, 1);
      const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
        email: `${role}.deleting@example.com`,
      });

      const answer = await remove(taxes, await signIn(harness.url, person));

      expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
      expect(await folderNames()).toEqual(['2026', 'Taxes']);
      expect(await folderIdOf(inside[0] ?? '')).toBe(taxes);
    },
  );

  it('lets an Admin delete a folder', async () => {
    const taxes = await made('Taxes');
    const admin = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      email: 'admin.deleting@example.com',
    });

    expect(await remove(taxes, await signIn(harness.url, admin))).toMatchObject({ status: 204 });
    expect(await folderNames()).toEqual([]);
  });

  describe('restoring', () => {
    it('brings a document trashed on its own back into its folder', async () => {
      const taxes = await made('Taxes');
      const [document = ''] = await documentsIn(taxes, 1);
      await call('DELETE', `/documents/${document}`);

      expect(await call('POST', `/trash/${document}/restore`)).toMatchObject({ status: 204 });

      expect(await folderIdOf(document)).toBe(taxes);
    });

    it('brings a document trashed on its own back to the top once its folder is gone', async () => {
      const taxes = await made('Taxes');
      const [document = ''] = await documentsIn(taxes, 1);
      await call('DELETE', `/documents/${document}`);
      await remove(taxes);

      expect(await call('POST', `/trash/${document}/restore`)).toMatchObject({ status: 204 });

      expect(await folderIdOf(document)).toBeNull();
    });

    it('brings a document trashed with its folder back to the top', async () => {
      const taxes = await made('Taxes');
      const [document = ''] = await documentsIn(await made('2026', taxes), 1);
      await remove(taxes);

      expect(await call('POST', `/trash/${document}/restore`)).toMatchObject({ status: 204 });

      expect(await folderIdOf(document)).toBeNull();
    });
  });

  describe('while something lands in the folder', () => {
    async function nothingKept(): Promise<void> {
      expect(await harness.sql('select id from documents')).toEqual([]);
      expect(await harness.sql('select id from document_versions')).toEqual([]);
      expect(await harness.storedKeys()).toEqual([]);
      expect(await harness.tempFiles()).toEqual([]);
    }

    /**
     * Starts an upload into `folder` and holds it open with part of the file sent, once the file
     * has started streaming to storage; `finish` sends the rest and answers the api's answer.
     */
    async function heldOpenUpload(folder: string) {
      const { body, contentType } = multipart([filePart('Held open.pdf', realPdf(256 * 1024))]);
      const request = httpRequest(`${harness.url}/api/v1/documents?folder=${folder}`, {
        method: 'POST',
        headers: {
          cookie: harness.cookie,
          'content-type': contentType,
          'content-length': String(body.length),
        },
      });
      const answer = new Promise<{ status?: number; body: unknown }>((resolve, reject) => {
        request.on('error', reject);
        request.on('response', (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            resolve({
              status: response.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString()) as unknown,
            });
          });
        });
      });
      const half = Math.floor(body.length / 2);
      request.write(body.subarray(0, half));
      while ((await harness.tempFiles()).length === 0) await wait(20);
      return {
        finish: () => {
          request.end(body.subarray(half));
          return answer;
        },
      };
    }

    it('refuses an upload still streaming with 404 folder_not_found, keeping nothing', async () => {
      const invoices = await made('Invoices');
      const upload = await heldOpenUpload(invoices);

      expect(await remove(invoices)).toMatchObject({ status: 204 });

      expect(await upload.finish()).toMatchObject({
        status: 404,
        body: { code: 'folder_not_found' },
      });
      await nothingKept();
    });

    it('refuses an upload whose save waits for the delete with 404, keeping nothing', async () => {
      const invoices = await made('Invoices');
      const upload = await heldOpenUpload(invoices);
      const deleting = new pg.Client({ connectionString: harness.databaseUrl });
      await deleting.connect();
      try {
        await deleting.query('begin');
        await deleting.query('select id from folders where id = $1 for update', [invoices]);
        const answer = upload.finish();
        await wait(300);
        await deleting.query('delete from folders where id = $1', [invoices]);
        await deleting.query('commit');

        expect(await answer).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
      } finally {
        await deleting.end();
      }
      await nothingKept();
    });

    it('trashes a document uploaded before the folder was deleted', async () => {
      const invoices = await made('Invoices');
      const upload = await harness.upload(
        [filePart('Site survey.pdf', realPdf(100))],
        `?folder=${invoices}`,
      );

      await remove(invoices);

      expect(await trashed()).toEqual([upload.body.id]);
    });

    it('waits for a document being saved into the folder, then trashes it too', async () => {
      const taxes = await made('Taxes');
      const year = await made('2026', taxes);
      const [document = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      const saving = new pg.Client({ connectionString: harness.databaseUrl });
      await saving.connect();
      try {
        await saving.query('begin');
        await saving.query('update documents set folder_id = $1 where id = $2', [year, document]);
        const deleting = remove(taxes);
        await wait(300);
        await saving.query('commit');

        expect(await deleting).toMatchObject({ status: 204 });
      } finally {
        await saving.end();
      }
      expect(await trashed()).toEqual([document]);
    });
  });
});
