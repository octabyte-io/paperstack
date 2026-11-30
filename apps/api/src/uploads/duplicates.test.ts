import { createHash } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

/** A fingerprint made of one repeated hex character, such as `b` → `bbb…b` (64 long). */
const fingerprint = (character: string) => character.repeat(64);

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

/** Asks for duplicates of `sha256` (sent as written) as the signed-in owner, or as `cookie`. */
async function check(sha256: string, cookie = harness.cookie) {
  const response = await fetch(
    `${harness.url}/api/v1/uploads/duplicates?sha256=${encodeURIComponent(sha256)}`,
    { headers: { cookie } },
  );
  return { status: response.status, body: await response.json() };
}

/** Adds one document at `createdAt` whose version 1 holds bytes with fingerprint `sha256`. */
async function addDocument(
  sha256: string,
  createdAt: string,
  to: { organizationId: string; userId: string } = harness.owner,
) {
  const [id = ''] = await addDocuments(harness.databaseUrl, to, 1, createdAt);
  await harness.sql('update document_versions set sha256 = $1 where document_id = $2', [
    sha256,
    id,
  ]);
  return id;
}

/** Adds version `versionNumber` to document `id`, made at `createdAt`, straight into the database. */
async function addVersion(id: string, versionNumber: number, sha256: string, createdAt: string) {
  await harness.sql(
    `insert into document_versions (document_id, organization_id, version_number, storage_key,
                                    file_name, mime_type, size_bytes, sha256, created_by, created_at)
     select id, organization_id, $2::int, id::text || '/v' || $2::int, file_name, 'application/pdf',
            2048, $3, created_by, $4::timestamptz
     from documents where id = $1`,
    [id, versionNumber, sha256, createdAt],
  );
}

const titleAt = (createdAt: string) => `Document ${createdAt} #1`;

describe('GET /api/v1/uploads/duplicates', () => {
  it('refuses a Viewer with 403 not_allowed', async () => {
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: `viewer-${String(Date.now())}@example.com`,
    });

    const answer = await check(fingerprint('b'), await signIn(harness.url, viewer));

    expect(answer).toEqual({
      status: 403,
      body: {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        code: 'not_allowed',
        detail: "Your role doesn't allow this.",
      },
    });
  });

  it.each([
    ['uppercase', 'B'.repeat(64)],
    ['63 characters', 'b'.repeat(63)],
    ['65 characters', 'b'.repeat(65)],
    ['not hex', 'g'.repeat(64)],
  ])('answers a plain 400 to a fingerprint in %s', async (_, sha256) => {
    const answer = await check(sha256);

    expect(answer).toEqual({
      status: 400,
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        code: 'validation_failed',
        detail: 'One field needs fixing.',
        errors: [{ field: 'sha256', message: expect.any(String) as unknown }],
      },
    });
  });

  it('answers 400 to a missing fingerprint and to an extra parameter', async () => {
    const missing = await fetch(`${harness.url}/api/v1/uploads/duplicates`, {
      headers: { cookie: harness.cookie },
    });
    const extra = await fetch(
      `${harness.url}/api/v1/uploads/duplicates?sha256=${fingerprint('b')}&document=x`,
      { headers: { cookie: harness.cookie } },
    );

    expect([missing.status, extra.status]).toEqual([400, 400]);
  });

  it('answers an empty list when no version holds those bytes', async () => {
    await addDocument(fingerprint('c'), '2026-03-01T10:00:00Z');

    expect(await check(fingerprint('b'))).toEqual({ status: 200, body: { duplicateOf: [] } });
  });

  it('names a document whose only version holds those bytes', async () => {
    const id = await addDocument(fingerprint('b'), '2026-03-01T10:00:00Z');

    expect(await check(fingerprint('b'))).toEqual({
      status: 200,
      body: {
        duplicateOf: [
          {
            documentId: id,
            title: titleAt('2026-03-01T10:00:00Z'),
            versionNumber: 1,
            isCurrentVersion: true,
            inTrash: false,
          },
        ],
      },
    });
  });

  it('never names identical bytes kept only in another organization', async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await addDocument(fingerprint('b'), '2026-03-01T10:00:00Z', other);

    expect(await check(fingerprint('b'))).toEqual({ status: 200, body: { duplicateOf: [] } });
  });

  it('names an older version that matches, saying it is not the current one', async () => {
    const id = await addDocument(fingerprint('b'), '2026-03-01T10:00:00Z');
    await addVersion(id, 2, fingerprint('c'), '2026-03-02T10:00:00Z');
    await addVersion(id, 3, fingerprint('d'), '2026-03-03T10:00:00Z');

    expect(await check(fingerprint('b'))).toMatchObject({
      status: 200,
      body: { duplicateOf: [{ documentId: id, versionNumber: 1, isCurrentVersion: false }] },
    });
  });

  it('names a document once, by the newest of its matching versions', async () => {
    const id = await addDocument(fingerprint('b'), '2026-03-01T10:00:00Z');
    await addVersion(id, 2, fingerprint('b'), '2026-03-02T10:00:00Z');
    await addVersion(id, 3, fingerprint('d'), '2026-03-03T10:00:00Z');

    expect(await check(fingerprint('b'))).toMatchObject({
      status: 200,
      body: { duplicateOf: [{ documentId: id, versionNumber: 2, isCurrentVersion: false }] },
    });
  });

  it('names trashed matches too, after the ones in use, each group newest first', async () => {
    const oldInUse = await addDocument(fingerprint('b'), '2026-03-01T10:00:00Z');
    const newTrashed = await addDocument(fingerprint('b'), '2026-03-04T10:00:00Z');
    const newInUse = await addDocument(fingerprint('b'), '2026-03-03T10:00:00Z');
    const oldTrashed = await addDocument(fingerprint('b'), '2026-03-02T10:00:00Z');
    // A newer matching version moves an older document up.
    await addVersion(oldInUse, 2, fingerprint('b'), '2026-03-05T10:00:00Z');
    await putInTrash(
      harness.databaseUrl,
      [newTrashed, oldTrashed],
      harness.owner,
      '2026-03-06T10:00:00Z',
    );

    const { body } = await check(fingerprint('b'));

    expect(body).toEqual({
      duplicateOf: [
        expect.objectContaining({ documentId: oldInUse, versionNumber: 2, inTrash: false }),
        expect.objectContaining({ documentId: newInUse, inTrash: false }),
        expect.objectContaining({ documentId: newTrashed, inTrash: true }),
        expect.objectContaining({ documentId: oldTrashed, inTrash: true }),
      ],
    });
  });

  it('names at most 10 documents, the newest', async () => {
    const ids = await addDocuments(harness.databaseUrl, harness.owner, 12);
    await harness.sql(
      `update document_versions v set sha256 = $1,
              created_at = '2026-03-01T00:00:00Z'::timestamptz + n * interval '1 hour'
       from (select id, row_number() over (order by id) as n from documents) d
       where v.document_id = d.id`,
      [fingerprint('b')],
    );
    const newestFirst = [...ids].sort().reverse();

    const { body } = await check(fingerprint('b'));

    expect(
      (body as { duplicateOf: { documentId: string }[] }).duplicateOf.map((d) => d.documentId),
    ).toEqual(newestFirst.slice(0, 10));
  });
});

describe('POST /api/v1/documents', () => {
  /** The SHA-256 of `bytes`, as storage writes it. */
  const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

  it('answers the same bytes uploaded twice with the first document, never the new one, and refuses neither', async () => {
    const bytes = realPdf(5000);

    const first = await harness.upload([filePart('invoice.pdf', bytes)]);
    const second = await harness.upload([filePart('invoice copy.pdf', bytes)]);

    expect([first.status, second.status]).toEqual([201, 201]);
    expect(first.body.duplicateOf).toEqual([]);
    expect(second.body.duplicateOf).toEqual([
      {
        documentId: first.body.id,
        title: 'invoice',
        versionNumber: 1,
        isCurrentVersion: true,
        inTrash: false,
      },
    ]);
    expect(await harness.sql('select count(*)::int as n from documents')).toEqual([{ n: 2 }]);
  });

  it('names a trashed match and a match on an older version exactly as the check does', async () => {
    const bytes = realPdf(5000);
    const sha256 = sha256Of(bytes);
    const olderVersion = await addDocument(sha256, '2026-03-01T10:00:00Z');
    await addVersion(olderVersion, 2, fingerprint('c'), '2026-03-02T10:00:00Z');
    const trashed = await addDocument(sha256, '2026-03-03T10:00:00Z');
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-03-04T10:00:00Z');
    const checked = await check(sha256);

    const { body } = await harness.upload([filePart('lease.pdf', bytes)]);

    expect(checked.body).toEqual({
      duplicateOf: [
        expect.objectContaining({ documentId: olderVersion, versionNumber: 1, inTrash: false }),
        expect.objectContaining({ documentId: trashed, inTrash: true }),
      ],
    });
    expect(body.duplicateOf).toEqual((checked.body as { duplicateOf: unknown }).duplicateOf);
  });
});

describe('POST /api/v1/documents/{id}/versions', () => {
  /** Uploads `bytes` as a new document named `name` and answers its id. */
  async function uploaded(name: string, bytes: Buffer): Promise<string> {
    const { status, body } = await harness.upload([filePart(name, bytes)]);
    expect(status).toBe(201);
    return String(body.id);
  }

  it('names no match for new bytes, never the version just added', async () => {
    const id = await uploaded('lease.pdf', realPdf(5000));

    const { status, body } = await harness.addVersion(id, [filePart('lease.pdf', realPdf(5000))]);

    expect(status).toBe(201);
    expect(body).toMatchObject({ id, duplicateOf: [] });
  });

  it('accepts bytes identical to the current version and names that version, now an older one', async () => {
    const bytes = realPdf(5000);
    const id = await uploaded('lease.pdf', bytes);

    const { status, body } = await harness.addVersion(id, [filePart('lease.pdf', bytes)]);

    expect(status).toBe(201);
    expect(body.duplicateOf).toEqual([
      { documentId: id, title: 'lease', versionNumber: 1, isCurrentVersion: false, inTrash: false },
    ]);
    expect(await harness.sql('select version_number from document_versions')).toHaveLength(2);
  });

  it('names an older matching version of the same document and another document, as the check does', async () => {
    const bytes = realPdf(5000);
    const id = await uploaded('lease.pdf', bytes);
    expect((await harness.addVersion(id, [filePart('lease.pdf', realPdf(5000))])).status).toBe(201);
    const other = await uploaded('lease copy.pdf', bytes);
    const checked = await check(createHash('sha256').update(bytes).digest('hex'));

    const { status, body } = await harness.addVersion(id, [filePart('lease.pdf', bytes)]);

    expect(status).toBe(201);
    expect(body.duplicateOf).toEqual([
      expect.objectContaining({ documentId: other, versionNumber: 1, isCurrentVersion: true }),
      expect.objectContaining({ documentId: id, versionNumber: 1, isCurrentVersion: false }),
    ]);
    expect(body.duplicateOf).toEqual((checked.body as { duplicateOf: unknown }).duplicateOf);
  });
});
