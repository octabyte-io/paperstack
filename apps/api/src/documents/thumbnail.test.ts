import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addOtherOrganization, putInTrash } from '../testing/documents.js';
import { sample } from '../testing/samples.js';
import { failThumbnail, moveAsNextVersion, putThumbnail } from '../testing/thumbnails.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const notFound = {
  type: 'about:blank',
  title: 'Not Found',
  status: 404,
  code: 'thumbnail_not_found',
  detail: 'This thumbnail does not exist.',
};

describe('GET /api/v1/documents/{id}/versions/{number}/thumbnail', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ logger });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Uploads one PNG as the signed-in owner and answers the new document's id. */
  async function uploaded(name = 'Logo.png'): Promise<string> {
    const upload = await harness.upload([filePart(name, await sample('png'), 'image/png')]);
    expect(upload.status).toBe(201);
    return String(upload.body.id);
  }

  /** Fetches a thumbnail as the signed-in owner (or as `cookie` says). */
  async function thumbnail(id: string, number: string | number, cookie = harness.cookie) {
    const response = await fetch(
      `${harness.url}/api/v1/documents/${id}/versions/${String(number)}/thumbnail`,
      { headers: { cookie } },
    );
    const body = Buffer.from(await response.arrayBuffer());
    const json = response.headers.get('content-type')?.includes('json')
      ? (JSON.parse(body.toString()) as unknown)
      : undefined;
    return { status: response.status, headers: response.headers, body, json };
  }

  it('answers 200 with the WebP shown in place, cached for good, with the safety headers', async () => {
    const id = await uploaded();
    const webp = await putThumbnail(harness, id);

    const answer = await thumbnail(id, 1);

    expect(answer.status).toBe(200);
    expect(answer.body.equals(webp)).toBe(true);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      'content-type': 'image/webp',
      'content-length': String(webp.length),
      'content-disposition': 'inline',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, max-age=31536000, immutable',
    });
  });

  it('serves any version of the document that has a thumbnail, not only the current one', async () => {
    const id = await uploaded('First.png');
    await moveAsNextVersion(harness, id, await uploaded('Second.png'));
    const first = await putThumbnail(harness, id, 1, '#c33');
    const second = await putThumbnail(harness, id, 2, '#33c');

    expect(first.equals(second)).toBe(false);
    expect((await thumbnail(id, 1)).body.equals(first)).toBe(true);
    expect((await thumbnail(id, 2)).body.equals(second)).toBe(true);
  });

  it('lets a Viewer fetch a thumbnail', async () => {
    const id = await uploaded();
    const webp = await putThumbnail(harness, id);
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');

    const answer = await thumbnail(id, 1, await signIn(harness.url, viewer));

    expect(answer.status).toBe(200);
    expect(answer.body.equals(webp)).toBe(true);
  });

  it('answers 404 thumbnail_not_found while the thumbnail is not made yet', async () => {
    const id = await uploaded();

    expect(await thumbnail(id, 1)).toMatchObject({ status: 404, json: notFound });
  });

  it('answers 404 thumbnail_not_found when making it failed', async () => {
    const id = await uploaded();
    await failThumbnail(harness, id);

    expect(await thumbnail(id, 1)).toMatchObject({ status: 404, json: notFound });
  });

  it.each(['2', '0', '-1', 'one', '1.0', '01', '1e0', '99999999999999999999'])(
    'answers 404 thumbnail_not_found for version number %j',
    async (number) => {
      const id = await uploaded();
      await putThumbnail(harness, id);

      expect(await thumbnail(id, number)).toMatchObject({ status: 404, json: notFound });
    },
  );

  it.each(['019a0000-0000-7000-8000-000000000000', 'not-an-id'])(
    'answers 404 thumbnail_not_found for document id %j',
    async (unknown) => {
      expect(await thumbnail(unknown, 1)).toMatchObject({ status: 404, json: notFound });
    },
  );

  it('answers 404 thumbnail_not_found for a document in the trash', async () => {
    const id = await uploaded();
    await putThumbnail(harness, id);
    await putInTrash(
      harness.databaseUrl,
      [id],
      { userId: harness.owner.userId },
      '2026-10-01T09:00:00Z',
    );

    expect(await thumbnail(id, 1)).toMatchObject({ status: 404, json: notFound });
  });

  it("answers 404 thumbnail_not_found for another organization's document", async () => {
    const id = await uploaded();
    await putThumbnail(harness, id);
    const other = await addOtherOrganization(harness.databaseUrl);
    await harness.sql('update documents set organization_id = $1 where id = $2', [
      other.organizationId,
      id,
    ]);
    await harness.sql('update document_versions set organization_id = $1 where document_id = $2', [
      other.organizationId,
      id,
    ]);

    expect(await thumbnail(id, 1)).toMatchObject({ status: 404, json: notFound });
  });

  it('answers 404 thumbnail_not_found and logs the key when the stored file is missing', async () => {
    const id = await uploaded();
    await putThumbnail(harness, id);
    const [row] = await harness.sql('select thumbnail_key from document_versions');
    const key = String(row?.thumbnail_key);
    await rm(join(harness.storageFolder, key));

    expect(await thumbnail(id, 1)).toMatchObject({ status: 404, json: notFound });
    expect(logger.at('error')).toContainEqual(
      `The stored thumbnail of version 1 of document ${id} is missing (key ${key}).`,
    );
  });
});
