import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import {
  asCookie,
  downloadExport,
  readZip,
  sha256Of,
  startFolderExport,
  usesZip64,
  waitForExport,
} from '../testing/exports.js';
import { callApi } from '../testing/folder-access.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** One more document than a plain ZIP can hold entries, so files/ alone takes ZIP64. */
const manyDocuments = 65_536;

/** `Note 00001` and so on: the title of document `n`, which holds the words `Note n`. */
const noteTitle = (n: number) => `Note ${String(n).padStart(5, '0')}`;

/**
 * Puts `count` tiny text documents straight into folder `folderId` (the api would take far too
 * long for 65,536 uploads), each with its stored file, oldest first: `Note 00001.txt` holding
 * `Note 1`, and so on.
 */
async function addTinyDocuments(harness: Harness, folderId: string, count: number) {
  const { organizationId, userId } = harness.owner;
  const documents = Array.from({ length: count }, (_, index) => {
    const documentId = randomUUID();
    const versionId = randomUUID();
    const bytes = Buffer.from(`Note ${String(index + 1)}`);
    return {
      documentId,
      versionId,
      title: noteTitle(index + 1),
      storageKey: `${organizationId}/${documentId}/${versionId}`,
      bytes,
    };
  });
  for (let start = 0; start < count; start += 500) {
    await Promise.all(
      documents.slice(start, start + 500).map(async ({ storageKey, bytes }) => {
        const path = join(harness.storageFolder, storageKey);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, bytes);
      }),
    );
  }
  const column = <K extends keyof (typeof documents)[number]>(key: K) =>
    documents.map((document) => document[key]);
  await queryTestDatabase(
    harness.databaseUrl,
    `with given as materialized (
       select given.*, '2026-01-01T00:00:00Z'::timestamptz + n * interval '1 second' as created_at
       from unnest($4::uuid[], $5::uuid[], $6::text[], $7::text[], $8::bigint[], $9::text[])
            with ordinality as given(document_id, version_id, title, storage_key, size_bytes,
                                     sha256, n)
     ), added as (
       insert into documents (id, organization_id, title, file_name, folder_id, created_by,
                              created_at, updated_by, updated_at)
       select document_id, $1, title, title || '.txt', $3, $2, created_at, $2, created_at
       from given
     )
     insert into document_versions (id, document_id, organization_id, version_number, file_name,
                                    storage_key, mime_type, size_bytes, sha256, created_by,
                                    created_at)
     select version_id, document_id, $1, 1, title || '.txt', storage_key, 'text/plain',
            size_bytes, sha256, $2, created_at
     from given`,
    [
      organizationId,
      userId,
      folderId,
      column('documentId'),
      column('versionId'),
      column('title'),
      column('storageKey'),
      documents.map(({ bytes }) => bytes.length),
      documents.map(({ bytes }) => sha256Of(bytes)),
    ],
  );
}

describe('a huge export switches to ZIP64 only when it needs to', () => {
  let harness: Harness;
  let worker: RunningWorker;

  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  const addFolder = async (name: string) => {
    const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId: null,
    });
    return (JSON.parse(answer.text) as { id: string }).id;
  };

  /** Exports folder `folderId` as the owner, waiting up to `seconds`, and answers it and its ZIP. */
  const exported = async (folderId: string, seconds?: number) => {
    const owner = asCookie(harness.cookie);
    const started = await startFolderExport(harness.url, owner, folderId);
    const id = String(started.body.id);
    const built = await waitForExport(harness.url, owner, id, seconds);
    const zip = Buffer.from(await (await downloadExport(harness.url, owner, id)).arrayBuffer());
    return { built, zip };
  };

  it(
    'exports 65,536 tiny documents as a ZIP64 that reads back whole',
    { timeout: 15 * 60_000 },
    async () => {
      const folderId = await addFolder('Notes');
      await addTinyDocuments(harness, folderId, manyDocuments);
      const { built, zip } = await exported(folderId, 10 * 60);
      expect(built).toMatchObject({
        state: 'ready',
        documentCount: manyDocuments,
        leftOutCount: 0,
      });
      expect(usesZip64(zip)).toBe(true);
      const entries = await readZip(zip);
      const files = `${entries[0]?.path ?? ''}files/Notes/`;
      expect(files).toMatch(/^PaperStack export - Notes - [\d-]{10}\/files\/Notes\/$/);
      const notes = entries.filter(({ path }) => path.startsWith(files) && path !== files);
      expect(notes).toHaveLength(manyDocuments);
      expect(notes[0]).toEqual({
        path: `${files}${noteTitle(1)}.txt`,
        bytes: Buffer.from('Note 1'),
      });
      expect(notes.at(-1)).toEqual({
        path: `${files}${noteTitle(manyDocuments)}.txt`,
        bytes: Buffer.from(`Note ${String(manyDocuments)}`),
      });
      expect(entries.at(-1)?.path).toMatch(/\/READ ME\.txt$/);
      // For the release's checks by hand (docs/releasing.md): opened in 7-Zip and The Unarchiver.
      const keep = process.env['KEEP_ZIP64_EXPORT'];
      if (keep) await writeFile(join(keep, built.fileName ?? 'zip64.zip'), zip);
    },
  );

  it('keeps a normal small export a plain ZIP', async () => {
    const folderId = await addFolder('Receipts');
    await harness.upload(
      [filePart('Receipt.txt', Buffer.from('Paid 12 euros'))],
      `?folder=${folderId}`,
    );
    const { built, zip } = await exported(folderId);
    expect(built).toMatchObject({ state: 'ready', documentCount: 1 });
    expect(usesZip64(zip)).toBe(false);
    expect((await readZip(zip)).map(({ path }) => path.split('/').slice(1).join('/'))).toContain(
      'files/Receipts/Receipt.txt',
    );
  });
});
