import { request as httpRequest } from 'node:http';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

interface Page {
  status: number;
  body: {
    items?: { id: string; folder: { id: string; name: string } | null }[];
    nextCursor?: string | null;
  } & Record<string, unknown>;
}

describe('documents in folders', () => {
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

  /** Puts a folder straight into the database and answers its id. */
  async function addFolder(
    name: string,
    parentId: string | null = null,
    organization: { organizationId: string; userId: string } = harness.owner,
  ): Promise<string> {
    const [row] = await harness.sql(
      `insert into folders (organization_id, parent_id, name, created_by)
       values ($1, $2, $3, $4) returning id::text`,
      [organization.organizationId, parentId, name, organization.userId],
    );
    return String(row?.id);
  }

  /** Adds `count` of the owner's documents, uploaded at `createdAt`, straight into `folderId`. */
  async function addDocumentsIn(
    folderId: string | null,
    count: number,
    createdAt?: string,
  ): Promise<string[]> {
    const ids = await addDocuments(harness.databaseUrl, harness.owner, count, createdAt);
    await harness.sql(`update documents set folder_id = $1 where id = any($2::uuid[])`, [
      folderId,
      ids,
    ]);
    return ids;
  }

  async function list(query = '', cookie = harness.cookie): Promise<Page> {
    const response = await fetch(`${harness.url}/api/v1/documents${query}`, {
      headers: { cookie },
    });
    return { status: response.status, body: (await response.json()) as Page['body'] };
  }

  const idsOf = (page: Page) => page.body.items?.map((item) => item.id);

  it('lists only the documents directly in a folder, not those in its subfolders', async () => {
    const invoices = await addFolder('Invoices');
    const year = await addFolder('2026', invoices);
    const direct = await addDocumentsIn(invoices, 2);
    await addDocumentsIn(year, 1);
    await addDocumentsIn(null, 1);

    const page = await list(`?folder=${invoices}`);

    expect(page.status).toBe(200);
    expect(idsOf(page)?.sort()).toEqual([...direct].sort());
  });

  it('lists only the documents in no folder for ?folder=top', async () => {
    const invoices = await addFolder('Invoices');
    await addDocumentsIn(invoices, 2);
    const top = await addDocumentsIn(null, 1);

    expect(idsOf(await list('?folder=top'))).toEqual(top);
  });

  it('lists every document, wherever it sits, without the parameter', async () => {
    const invoices = await addFolder('Invoices');
    const inside = await addDocumentsIn(invoices, 1, '2026-10-01T09:00:00Z');
    const top = await addDocumentsIn(null, 1, '2026-10-02T09:00:00Z');

    expect(idsOf(await list())).toEqual([...top, ...inside]);
  });

  it('leaves trashed documents out of a folder', async () => {
    const invoices = await addFolder('Invoices');
    const [kept, trashed] = await addDocumentsIn(invoices, 2);
    await harness.sql(
      `update documents set deleted_at = now(), deleted_by = created_by where id = $1`,
      [trashed],
    );

    expect(idsOf(await list(`?folder=${invoices}`))).toEqual([kept]);
  });

  it('pages through a folder newest first with the same cursor as the main list', async () => {
    const invoices = await addFolder('Invoices');
    const older = await addDocumentsIn(invoices, 1, '2026-10-01T09:00:00Z');
    const newer = await addDocumentsIn(invoices, 1, '2026-10-02T09:00:00Z');
    await addDocumentsIn(null, 1, '2026-10-03T09:00:00Z');

    const first = await list(`?folder=${invoices}&limit=1`);
    const second = await list(
      `?folder=${invoices}&limit=1&cursor=${String(first.body.nextCursor)}`,
    );

    expect(idsOf(first)).toEqual(newer);
    expect(idsOf(second)).toEqual(older);
    expect(second.body.nextCursor).toBeNull();
  });

  it('gives every document its folder, or null at the top', async () => {
    const invoices = await addFolder('Invoices');
    const [inside] = await addDocumentsIn(invoices, 1, '2026-10-01T09:00:00Z');
    const [top] = await addDocumentsIn(null, 1, '2026-10-02T09:00:00Z');

    const { body } = await list();
    const one = await fetch(`${harness.url}/api/v1/documents/${String(inside)}`, {
      headers: { cookie: harness.cookie },
    });

    expect(body.items).toMatchObject([
      { id: top, folder: null },
      { id: inside, folder: { id: invoices, name: 'Invoices' } },
    ]);
    expect(await one.json()).toMatchObject({ folder: { id: invoices, name: 'Invoices' } });
  });

  it('answers a new upload with no folder', async () => {
    const upload = await harness.upload([filePart('Site survey.pdf', realPdf(100))]);

    expect(upload.body).toMatchObject({ folder: null });
  });

  it.each([
    ['an unknown', '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'],
    ['a malformed', 'not-a-folder'],
  ])('answers 404 folder_not_found for %s folder', async (_, id) => {
    const page = await list(`?folder=${id}`);

    expect(page.status).toBe(404);
    expect(page.body).toMatchObject({ code: 'folder_not_found' });
  });

  it("answers 404 folder_not_found for another organization's folder", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const theirs = await addFolder('Theirs', null, other);

    const page = await list(`?folder=${theirs}`);

    expect(page.status).toBe(404);
    expect(page.body).toMatchObject({ code: 'folder_not_found' });
  });

  it('lets a Viewer list a folder', async () => {
    const invoices = await addFolder('Invoices');
    const inside = await addDocumentsIn(invoices, 1);
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');
    const cookie = await signIn(harness.url, viewer);

    expect(idsOf(await list(`?folder=${invoices}`, cookie))).toEqual(inside);
  });

  describe('uploading into a folder', () => {
    /**
     * Sends only the headers of an upload to `?folder=<folder>`, holding the body back, and answers
     * the api's status and body: an answer here came before any byte of the file was read.
     */
    function headersOnlyUpload(folder: string): Promise<{ status?: number; body: unknown }> {
      const { body, contentType } = multipart([filePart('Held back.pdf', realPdf(100))]);
      return new Promise((resolve, reject) => {
        const request = httpRequest(`${harness.url}/api/v1/documents?folder=${folder}`, {
          method: 'POST',
          headers: {
            cookie: harness.cookie,
            'content-type': contentType,
            'content-length': String(body.length),
          },
        });
        request.on('error', reject);
        request.on('response', (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            request.destroy();
            resolve({
              status: response.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString()) as unknown,
            });
          });
        });
        request.flushHeaders();
      });
    }

    async function nothingKept(): Promise<void> {
      expect(await harness.sql('select id from documents')).toEqual([]);
      expect(await harness.sql('select id from document_versions')).toEqual([]);
      expect(await harness.storedKeys()).toEqual([]);
      expect(await harness.tempFiles()).toEqual([]);
    }

    it('puts an upload with ?folder= into that folder', async () => {
      const invoices = await addFolder('Invoices');

      const upload = await harness.upload(
        [filePart('Site survey.pdf', realPdf(100))],
        `?folder=${invoices}`,
      );

      expect(upload.status).toBe(201);
      expect(upload.body).toMatchObject({ folder: { id: invoices, name: 'Invoices' } });
      expect(idsOf(await list(`?folder=${invoices}`))).toEqual([upload.body.id]);
      expect(idsOf(await list('?folder=top'))).toEqual([]);
    });

    it('puts an upload without ?folder= at the top', async () => {
      await addFolder('Invoices');

      const upload = await harness.upload([filePart('Site survey.pdf', realPdf(100))]);

      expect(idsOf(await list('?folder=top'))).toEqual([upload.body.id]);
    });

    it.each([
      ['an unknown', () => Promise.resolve('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')],
      ['a malformed', () => Promise.resolve('not-a-folder')],
      [
        "another organization's",
        async () => addFolder('Theirs', null, await addOtherOrganization(harness.databaseUrl)),
      ],
    ])(
      'refuses an upload into %s folder with 404 before reading a byte, keeping nothing',
      async (_, folderOf) => {
        const answer = await headersOnlyUpload(await folderOf());

        expect(answer).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
        await nothingKept();
      },
    );

    it('answers a Viewer uploading into a folder with 403, changing nothing', async () => {
      const invoices = await addFolder('Invoices');
      const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
        email: 'viewer.uploading@example.com',
      });
      const { body, contentType } = multipart([filePart('Site survey.pdf', realPdf(100))]);

      const upload = await harness.post(
        body,
        { 'content-type': contentType, cookie: await signIn(harness.url, viewer) },
        `?folder=${invoices}`,
      );

      expect(upload.status).toBe(403);
      expect(upload.body).toMatchObject({ code: 'not_allowed' });
      await nothingKept();
    });
  });
});
