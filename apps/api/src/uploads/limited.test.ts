import { createHash } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

/** The SHA-256 of `bytes`, as storage writes it. */
const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// "HR" is limited to Sara; "Sales" is open. Ali, a Member, is outside HR.
describe('uploads and the duplicate warning around a limited folder', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let cookies: Record<'sara' | 'ali', string>;
  let sara: Awaited<ReturnType<typeof addPerson>>;
  let hr: string;
  let sales: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const person = (name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', { name, email });
    sara = await person('Sara Khan', 'sara@example.com');
    const ali = await person('Ali Raza', 'ali@example.com');
    cookies = {
      sara: await signIn(harness.url, sara),
      ali: await signIn(harness.url, ali),
    };
  });

  beforeEach(async () => {
    await harness.reset();
    hr = await make('HR');
    sales = await make('Sales');
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  async function make(name: string): Promise<string> {
    const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId: null,
    });
    expect(answer.status).toBe(201);
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  /** Uploads `bytes` as `name` into folder `folder` (the top when null), as `cookie`. */
  async function upload(cookie: string, name: string, bytes: Buffer, folder: string | null) {
    const { body, contentType } = multipart([filePart(name, bytes)]);
    return harness.post(
      body,
      { 'content-type': contentType, cookie },
      folder === null ? '' : `?folder=${folder}`,
    );
  }

  /** Adds one document holding bytes with fingerprint `sha256` in `folder` (null: the top). */
  async function keep(sha256: string, createdAt: string, folder: string | null): Promise<string> {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1, createdAt);
    await harness.sql('update document_versions set sha256 = $1 where document_id = $2', [
      sha256,
      id,
    ]);
    await harness.sql('update documents set folder_id = $1 where id = $2', [folder, id]);
    return id;
  }

  /** The documents the duplicate check names for `sha256` as `cookie`, by id. */
  async function named(sha256: string, cookie: string): Promise<string[]> {
    const answer = await callApi(
      harness.url,
      cookie,
      'GET',
      `/api/v1/uploads/duplicates?sha256=${sha256}`,
    );
    expect(answer.status).toBe(200);
    const { duplicateOf } = JSON.parse(answer.text) as { duplicateOf: { documentId: string }[] };
    return duplicateOf.map(({ documentId }) => documentId);
  }

  const counted = async () =>
    harness.sql('select (select count(*)::int from documents) as documents');

  describe('uploading into a hidden folder', () => {
    it('answers Ali byte for byte as for a missing folder and stores nothing', async () => {
      const keysBefore = await harness.storedKeys();
      const missing = await upload(cookies.ali, 'pay.pdf', realPdf(4000), unknownId);

      const hidden = await upload(cookies.ali, 'pay.pdf', realPdf(4000), hr);

      expect(missing.status).toBe(404);
      expect(hidden.body).toEqual(missing.body);
      expect(await counted()).toEqual([{ documents: 0 }]);
      expect(await harness.storedKeys()).toEqual(keysBefore);
    });

    it('waits for a change to the folder access in progress and then refuses Ali', async () => {
      const client = new pg.Client({ connectionString: harness.databaseUrl });
      await client.connect();
      try {
        // Takes the organization's folder lock, as an access change does, and limits Sales to
        // nobody, without letting it go yet.
        await client.query('begin');
        await client.query(
          `select pg_advisory_xact_lock(hashtextextended('paperstack:folders:' || $1, 0))`,
          [harness.owner.organizationId],
        );
        await client.query('update folders set limited = true where id = $1', [sales]);
        const uploading = upload(cookies.ali, 'pay.pdf', realPdf(4000), sales);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await client.query('commit');

        expect((await uploading).status).toBe(404);
      } finally {
        await client.end();
      }
      expect(await counted()).toEqual([{ documents: 0 }]);
    });

    it('lets Sara, on its list, upload into it', async () => {
      expect((await upload(cookies.sara, 'pay.pdf', realPdf(4000), hr)).status).toBe(201);
    });
  });

  describe('"This file already exists"', () => {
    it('names only the copies Ali can see, in use and in the trash', async () => {
      const sha256 = 'b'.repeat(64);
      const atTop = await keep(sha256, '2026-03-01T10:00:00Z', null);
      const inSales = await keep(sha256, '2026-03-02T10:00:00Z', sales);
      await keep(sha256, '2026-03-03T10:00:00Z', hr);
      const trashedAtTop = await keep(sha256, '2026-03-04T10:00:00Z', null);
      const trashedInHr = await keep(sha256, '2026-03-05T10:00:00Z', hr);
      await putInTrash(
        harness.databaseUrl,
        [trashedAtTop, trashedInHr],
        harness.owner,
        '2026-03-06T10:00:00Z',
      );

      expect(await named(sha256, cookies.ali)).toEqual([inSales, atTop, trashedAtTop]);
      expect(await named(sha256, cookies.sara)).toHaveLength(5);
      expect(await named(sha256, harness.cookie)).toHaveLength(5);
    });

    it('never names to Ali a trashed copy left to the Owner and Admins, but does to them', async () => {
      const sha256 = 'c'.repeat(64);
      const left = await keep(sha256, '2026-03-01T10:00:00Z', null);
      await putInTrash(harness.databaseUrl, [left], harness.owner, '2026-03-02T10:00:00Z');
      await harness.sql('update documents set left_to_owner_and_admins = true where id = $1', [
        left,
      ]);

      expect(await named(sha256, cookies.ali)).toEqual([]);
      expect(await named(sha256, harness.cookie)).toEqual([left]);
    });

    it('names nothing when every copy is hidden, and lets the upload through', async () => {
      const bytes = realPdf(5000);
      const sha256 = sha256Of(bytes);
      await keep(sha256, '2026-03-01T10:00:00Z', hr);
      const trashed = await keep(sha256, '2026-03-02T10:00:00Z', hr);
      await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-03-03T10:00:00Z');

      expect(await named(sha256, cookies.ali)).toEqual([]);
      const uploaded = await upload(cookies.ali, 'pay.pdf', bytes, null);

      expect(uploaded.status).toBe(201);
      expect(uploaded.body.duplicateOf).toEqual([]);
    });

    it('names in the upload reply only the copies Ali can see, as the check does', async () => {
      const bytes = realPdf(5000);
      const sha256 = sha256Of(bytes);
      const inSales = await keep(sha256, '2026-03-01T10:00:00Z', sales);
      await keep(sha256, '2026-03-02T10:00:00Z', hr);

      const uploaded = await upload(cookies.ali, 'pay.pdf', bytes, sales);

      expect(uploaded.status).toBe(201);
      expect(uploaded.body.duplicateOf).toEqual([expect.objectContaining({ documentId: inSales })]);
    });

    it('names to Ali, in the check and the upload reply, no copy limited to Sara, in use or in the trash', async () => {
      const bytes = realPdf(5000);
      const sha256 = sha256Of(bytes);
      const open = await keep(sha256, '2026-03-01T10:00:00Z', sales);
      const limited = await keep(sha256, '2026-03-02T10:00:00Z', sales);
      const trashed = await keep(sha256, '2026-03-03T10:00:00Z', null);
      await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-03-04T10:00:00Z');
      await harness.sql(
        `with limited as (update documents set limited = true where id = any($1) returning id)
         insert into document_people (document_id, membership_id, level)
         select id, $2, 'view' from limited`,
        [[limited, trashed], sara.membershipId],
      );

      expect(await named(sha256, cookies.ali)).toEqual([open]);
      expect(await named(sha256, cookies.sara)).toEqual([limited, open, trashed]);
      const uploaded = await upload(cookies.ali, 'pay.pdf', bytes, sales);
      expect(uploaded.body.duplicateOf).toEqual([expect.objectContaining({ documentId: open })]);
    });

    it('names in a new version reply only the copies Ali can see', async () => {
      const bytes = realPdf(5000);
      const sha256 = sha256Of(bytes);
      await keep(sha256, '2026-03-01T10:00:00Z', hr);
      const [mine = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);

      const { status, body } = await harness.addVersion(mine, [filePart('pay.pdf', bytes)], {
        cookie: cookies.ali,
      });

      expect(status).toBe(201);
      expect(body.duplicateOf).toEqual([]);
    });
  });
});
