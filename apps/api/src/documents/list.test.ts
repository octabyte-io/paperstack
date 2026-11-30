import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments as addDocumentsTo, addOtherOrganization } from '../testing/documents.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

interface Page {
  status: number;
  body: { items?: { id: string; title: string }[]; nextCursor?: string | null } & Record<
    string,
    unknown
  >;
}

describe('GET /api/v1/documents', () => {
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

  /** Asks for one page of the list as the signed-in owner; `query` is the raw query string. */
  async function list(query = ''): Promise<Page> {
    const response = await fetch(`${harness.url}/api/v1/documents${query}`, {
      headers: { cookie: harness.cookie },
    });
    return { status: response.status, body: (await response.json()) as Page['body'] };
  }

  /** Adds `count` of the owner's documents (or another organization's) straight into the database. */
  const addDocuments = (
    count: number,
    createdAt?: string,
    to: { organizationId: string; userId: string } = harness.owner,
  ) => addDocumentsTo(harness.databaseUrl, to, count, createdAt);

  it('answers an organization with no documents with an empty last page', async () => {
    const page = await list();

    expect(page).toEqual({ status: 200, body: { items: [], nextCursor: null } });
  });

  it('lists an uploaded document exactly as the upload answered it, without its duplicates', async () => {
    const upload = await harness.upload([filePart('Site survey.pdf', realPdf(100))]);
    const { duplicateOf, ...document } = upload.body;

    const page = await list();

    expect(duplicateOf).toEqual([]);
    expect(page).toEqual({ status: 200, body: { items: [document], nextCursor: null } });
  });

  it("shows the current version's type, size and number", async () => {
    const [id] = await addDocuments(1);
    await harness.sql(
      `insert into document_versions (document_id, organization_id, version_number, storage_key,
                                      file_name, mime_type, size_bytes, sha256, created_by)
       select id, organization_id, 2, 'v2-key', 'scan.png', 'image/png', 5000000000,
              '${'b'.repeat(64)}', created_by
       from documents where id = '${String(id)}'`,
    );

    const { body } = await list();

    expect(body.items).toMatchObject([
      { id, mimeType: 'image/png', sizeBytes: 5_000_000_000, versionNumber: 2 },
    ]);
  });

  it('puts the newest first, breaking a tie on the upload time by id, highest first', async () => {
    const oldest = await addDocuments(1, '2026-10-01T09:00:00Z');
    const newest = await addDocuments(1, '2026-10-03T09:00:00Z');
    const tied = await addDocuments(2, '2026-10-02T09:00:00Z');

    const { body } = await list();

    // Ids (UUIDv7) as lowercase hex compare as text the way Postgres orders them.
    const tiedHighestFirst = [...tied].sort().reverse();
    expect(body.items?.map((item) => item.id)).toEqual([...newest, ...tiedHighestFirst, ...oldest]);
    const ann = { id: harness.owner.userId, name: 'Ann Lee', deactivated: false };
    expect(body.items?.[0]).toEqual({
      id: newest[0],
      title: 'Document 2026-10-03T09:00:00Z #1',
      fileName: 'Document 2026-10-03T09:00:00Z #1.pdf',
      description: '',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      versionNumber: 1,
      versionId: expect.any(String) as unknown,
      thumbnailUrl: null,
      thumbnailPending: true,
      createdAt: '2026-10-03T09:00:00.000Z',
      createdBy: ann,
      updatedAt: '2026-10-03T09:00:00.000Z',
      updatedBy: ann,
      tags: [],
      folder: null,
      values: [],
      level: 'manage',
      limited: false,
      pluginsCanSee: true,
    });
  });

  it('sends 50 documents a page unless asked, and at most 100', async () => {
    await addDocuments(120);

    expect((await list()).body.items).toHaveLength(50);
    expect((await list('?limit=100')).body.items).toHaveLength(100);
    expect((await list('?limit=7')).body.items).toHaveLength(7);
    expect(await list('?limit=101')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'limit' }] },
    });
  });

  /** Follows `nextCursor` from the first page to the last, answering every id in order. */
  async function walk(limit: number, betweenPages = async () => {}): Promise<string[]> {
    const ids: string[] = [];
    let query = `?limit=${String(limit)}`;
    for (;;) {
      const { status, body } = await list(query);
      expect(status).toBe(200);
      ids.push(...(body.items ?? []).map((item) => item.id));
      if (body.nextCursor === null) return ids;
      query = `?limit=${String(limit)}&cursor=${String(body.nextCursor)}`;
      await betweenPages();
    }
  }

  it('walks the cursor to null, showing every document exactly once, newest first', async () => {
    const oldest = await addDocuments(3, '2026-10-01T09:00:00Z');
    const newest = await addDocuments(4, '2026-10-02T09:00:00Z');

    const ids = await walk(2);

    expect(ids).toEqual([...newest.sort().reverse(), ...oldest.sort().reverse()]);
  });

  it('ends on a full page with nextCursor null when nothing follows', async () => {
    await addDocuments(4);

    const first = await list('?limit=4');

    expect(first.body).toMatchObject({ nextCursor: null });
  });

  it('keeps upload times apart to the microsecond, so no document is skipped or repeated', async () => {
    const a = await addDocuments(1, '2026-10-01T09:00:00.123455Z');
    const b = await addDocuments(1, '2026-10-01T09:00:00.123456Z');
    const c = await addDocuments(1, '2026-10-01T09:00:00.123457Z');

    expect(await walk(1)).toEqual([...c, ...b, ...a]);
  });

  it('neither repeats nor skips a document while others upload during the walk', async () => {
    const before = await addDocuments(9, '2026-10-01T09:00:00Z');

    const ids = await walk(2, async () => {
      await addDocuments(3);
    });

    expect(ids).toEqual(before.sort().reverse());
  });

  it.each([
    ['not base64url JSON', 'not-a-cursor!'],
    ['a different JSON shape', Buffer.from('{"page":2}').toString('base64url')],
    [
      'a tampered position',
      Buffer.from('{"createdAt":"2026-02-31T09:00:00.000000Z","id":"x"}').toString('base64url'),
    ],
    ['empty', ''],
  ])('answers 400 validation_failed on cursor for a cursor that is %s', async (_, cursor) => {
    const page = await list(`?cursor=${cursor}`);

    expect(page).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'cursor' }] },
    });
  });

  it('answers 400 validation_failed on cursor for a cursor with one character changed', async () => {
    await addDocuments(3);
    const cursor = String((await list('?limit=1')).body.nextCursor);
    const tampered = `${cursor.slice(0, 10)}${cursor[10] === 'A' ? 'B' : 'A'}${cursor.slice(11)}`;

    const page = await list(`?cursor=${tampered}`);

    expect(page).toMatchObject({ status: 400, body: { errors: [{ field: 'cursor' }] } });
  });

  it.each(['0', '-1', '1.5', 'ten', '', '101'])(
    'answers 400 validation_failed on limit for limit=%s',
    async (limit) => {
      const page = await list(`?limit=${limit}`);

      expect(page).toMatchObject({
        status: 400,
        body: { code: 'validation_failed', errors: [{ field: 'limit' }] },
      });
    },
  );

  it("never shows another organization's documents", async () => {
    await addDocuments(3, undefined, await addOtherOrganization(harness.databaseUrl));
    const ours = await addDocuments(2);

    expect(await walk(1)).toEqual(ours.sort().reverse());
  });

  it('leaves out documents in the trash', async () => {
    const [trashed, kept] = await addDocuments(2);
    await harness.sql(
      `update documents set deleted_at = now(), deleted_by = created_by where id = '${String(trashed)}'`,
    );

    expect(await walk(1)).toEqual([kept]);
  });

  it('answers 401 not_signed_in without a session', async () => {
    const response = await fetch(`${harness.url}/api/v1/documents`);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'not_signed_in' });
  });
});
