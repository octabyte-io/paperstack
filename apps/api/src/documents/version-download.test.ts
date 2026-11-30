import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { sample } from '../testing/samples.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('GET /api/v1/documents/{id}/versions/{number}/download', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ logger });
  });

  beforeEach(async () => {
    await harness.reset();
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** A document uploaded as "Lease.pdf" (v1), then given "Lease scan.png" (v2): now "Lease.png". */
  async function leaseWithTwoVersions() {
    const v1 = realPdf(70_000);
    const upload = await harness.upload([filePart('Lease.pdf', v1)]);
    expect(upload.status).toBe(201);
    const id = String(upload.body.id);
    const v2 = await sample('png');
    const added = await harness.addVersion(id, [filePart('Lease scan.png', v2, 'image/png')]);
    expect(added.body.fileName).toBe('Lease.png');
    return { id, v1, v2 };
  }

  /** Downloads version `number` as the signed-in owner (or as `cookie` says). */
  async function download(id: string, number: string, cookie = harness.cookie) {
    const response = await fetch(
      `${harness.url}/api/v1/documents/${id}/versions/${number}/download`,
      { headers: { cookie } },
    );
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    };
  }

  /** The status and problem code of a refused download. */
  async function refusal(id: string, number: string) {
    const answer = await download(id, number);
    return { status: answer.status, code: (JSON.parse(answer.body.toString()) as Problem).code };
  }

  interface Problem {
    code: string;
  }

  it("sends an old version byte for byte, saved as the current name with that version's extension", async () => {
    const { id, v1 } = await leaseWithTwoVersions();

    const answer = await download(id, '1');

    expect(answer.status).toBe(200);
    expect(answer.body.equals(v1)).toBe(true);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      'content-type': 'application/pdf',
      'content-length': String(v1.length),
      'content-disposition': 'attachment; filename="Lease.pdf"',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, no-store',
      'accept-ranges': 'none',
    });
  });

  it('follows a renamed document and sends the current version by its number too', async () => {
    const { id, v2 } = await leaseWithTwoVersions();
    const renamed = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ fileName: 'Signed contract.png' }),
    });
    expect(renamed.status).toBe(200);

    const [first, second] = [await download(id, '1'), await download(id, '2')];

    expect(first.headers.get('content-disposition')).toBe(
      'attachment; filename="Signed contract.pdf"',
    );
    expect(second.body.equals(v2)).toBe(true);
    expect(second.headers.get('content-disposition')).toBe(
      'attachment; filename="Signed contract.png"',
    );
  });

  it('lets a Viewer download an old version', async () => {
    const { id, v1 } = await leaseWithTwoVersions();
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: `viewer-${String(Date.now())}@example.com`,
    });

    const answer = await download(id, '1', await signIn(harness.url, viewer));

    expect(answer.status).toBe(200);
    expect(answer.body.equals(v1)).toBe(true);
  });

  it.each(['99', '0', 'abc', '-1', '1.5', '01', '9999999999'])(
    'answers the version %j with 404 version_not_found',
    async (number) => {
      const { id } = await leaseWithTwoVersions();

      expect(await refusal(id, number)).toEqual({ status: 404, code: 'version_not_found' });
    },
  );

  describe('answers 404 document_not_found, whatever the number, for', () => {
    it.each([
      ['an unknown id', () => Promise.resolve('01900000-0000-7000-8000-000000000000')],
      ['a malformed id', () => Promise.resolve('not-an-id')],
      [
        "another organization's document",
        async () => {
          const other = await addOtherOrganization(harness.databaseUrl);
          const [id] = await addDocuments(harness.databaseUrl, other, 1);
          return String(id);
        },
      ],
      [
        'a document in the trash',
        async () => {
          const { id } = await leaseWithTwoVersions();
          await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-01-01');
          return id;
        },
      ],
    ])('%s', async (_, documentId) => {
      const id = await documentId();

      for (const number of ['1', '99', 'abc']) {
        expect(await refusal(id, number)).toEqual({ status: 404, code: 'document_not_found' });
      }
    });
  });

  it('answers 500 document_file_missing and logs the key when the stored file is gone', async () => {
    const { id } = await leaseWithTwoVersions();
    const [first] = await harness.sql(
      'select storage_key from document_versions where version_number = 1',
    );
    const key = String(first?.storage_key);
    await rm(join(harness.storageFolder, key));

    expect(await refusal(id, '1')).toEqual({ status: 500, code: 'document_file_missing' });
    expect(logger.at('error')).toContain(
      `The stored file of version 1 of document ${id} is missing (key ${key}).`,
    );
  });

  it('records the download with the version number, on the document, and a preview records nothing', async () => {
    const { id } = await leaseWithTwoVersions();

    await download(id, '1');
    const preview = await fetch(`${harness.url}/api/v1/documents/${id}/versions/1/preview`, {
      headers: { cookie: harness.cookie },
    });
    await preview.arrayBuffer();

    expect(preview.status).toBe(200);
    expect((await recordedEntries(harness.url, harness.cookie))[0]).toEqual({
      activity: 'version.downloaded',
      subject: { kind: 'document', id, name: 'Lease' },
      details: { version: 1 },
    });
  });
});
