import { largeTextFile } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { putFailedFileText, putFileText } from '../testing/file-texts.js';
import { putInTrash } from '../testing/documents.js';
import { limitDocument } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('GET /api/v1/documents/{id}/text and /versions/{number}/text', () => {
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

  /** Uploads a TXT as the Owner and answers the document's id. */
  async function uploaded(name = 'Notes.txt') {
    const upload = await harness.upload([filePart(name, 'Some words', 'text/plain')]);
    expect(upload.status).toBe(201);
    return String(upload.body.id);
  }

  /** Adds a version to document `id` as the Owner. */
  async function addVersion(id: string) {
    const added = await harness.addVersion(id, [filePart('Notes.txt', 'Newer', 'text/plain')]);
    expect(added.status).toBe(201);
  }

  /** The id of version `number` of document `id`. */
  async function versionId(id: string, number = 1) {
    const [row] = await harness.sql(
      'select id::text from document_versions where document_id = $1 and version_number = $2',
      [id, number],
    );
    return String(row?.id);
  }

  /** Reads `path` (after `/api/v1/documents/`) as the Owner, or as `cookie`. */
  async function read(path: string, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/documents/${path}`, {
      headers: { cookie },
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it("answers the current version's words, read and not cut", async () => {
    const id = await uploaded();
    await putFileText(harness.databaseUrl, await versionId(id), 'Lease for the harbour office');

    expect(await read(`${id}/text`)).toEqual({
      status: 200,
      body: {
        versionNumber: 1,
        state: 'read',
        text: 'Lease for the harbour office',
        cut: false,
        pluginTexts: [],
      },
    });
  });

  it('answers not_read_yet with no text for a version not read yet', async () => {
    const id = await uploaded();

    expect(await read(`${id}/text`)).toEqual({
      status: 200,
      body: { versionNumber: 1, state: 'not_read_yet', text: '', cut: false, pluginTexts: [] },
    });
  });

  it("answers failed with no text for a version whose file couldn't be read", async () => {
    const id = await uploaded();
    await putFailedFileText(harness.databaseUrl, await versionId(id));

    expect(await read(`${id}/text`)).toEqual({
      status: 200,
      body: { versionNumber: 1, state: 'failed', text: '', cut: false, pluginTexts: [] },
    });
  });

  it('says a text cut at 1,000,000 characters was cut', async () => {
    const id = await uploaded();
    await putFileText(
      harness.databaseUrl,
      await versionId(id),
      largeTextFile(3 * 1024 * 1024).toString(),
    );

    const answer = await read(`${id}/text`);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ state: 'read', cut: true });
    expect(answer.body.text).toHaveLength(1_000_000);
  });

  it("answers each version's own file text, and the current one at the document's address", async () => {
    const id = await uploaded();
    await addVersion(id);
    await putFileText(harness.databaseUrl, await versionId(id, 1), 'First draft');
    await putFileText(harness.databaseUrl, await versionId(id, 2), 'Signed copy');

    expect((await read(`${id}/versions/1/text`)).body).toEqual({
      versionNumber: 1,
      state: 'read',
      text: 'First draft',
      cut: false,
      pluginTexts: [],
    });
    expect((await read(`${id}/versions/2/text`)).body).toMatchObject({ text: 'Signed copy' });
    expect((await read(`${id}/text`)).body).toMatchObject({
      versionNumber: 2,
      text: 'Signed copy',
    });
  });

  it.each(['3', '0', 'one'])(
    'answers version number %s, which it never had, with 404',
    async (number) => {
      const id = await uploaded();

      const answer = await read(`${id}/versions/${number}/text`);

      expect(answer.status).toBe(404);
      expect(answer.body).toMatchObject({ code: 'version_not_found' });
    },
  );

  it.each(['00000000-0000-4000-8000-000000000000', 'not-an-id'])(
    'answers document %s, unknown or malformed, with 404',
    async (id) => {
      for (const path of [`${id}/text`, `${id}/versions/1/text`]) {
        const answer = await read(path);
        expect(answer.status).toBe(404);
        expect(answer.body).toMatchObject({ code: 'document_not_found' });
      }
    },
  );

  it('answers a document in the trash with 404, like any document read', async () => {
    const id = await uploaded();
    await putFileText(harness.databaseUrl, await versionId(id), 'Lease');
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-10-01T09:00:00Z');

    for (const path of [`${id}/text`, `${id}/versions/1/text`]) {
      expect(await read(path)).toMatchObject({
        status: 404,
        body: { code: 'document_not_found' },
      });
    }
  });

  it('answers a Viewer the same words, and a limited document they are not named on with 404', async () => {
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');
    const viewerCookie = await signIn(harness.url, viewer);
    const id = await uploaded();
    await putFileText(harness.databaseUrl, await versionId(id), 'Lease');

    expect((await read(`${id}/text`, viewerCookie)).body).toMatchObject({ text: 'Lease' });

    await limitDocument(harness.url, harness.cookie, id, []);
    for (const path of [`${id}/text`, `${id}/versions/1/text`]) {
      expect(await read(path, viewerCookie)).toMatchObject({
        status: 404,
        body: { code: 'document_not_found' },
      });
    }
  });
});
