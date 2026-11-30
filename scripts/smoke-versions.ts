// Versions in `pnpm smoke` (scripts/smoke.ts): before the api restarts, a second version with a Change
// note is added over HTTP through the web port to a small document, and a Viewer's version is refused;
// after the restart, the history still lists both, newest first with the note, and the first version
// still downloads byte for byte. On the 20 MB document, a small second version is added and version 1
// restored as version 3 before the restart; it downloads whole before and after, and the history
// still says version 3 was restored from 1.
import { realPdf } from '@paperstack/config/test-files';
import { downloadFile, expectEqual, get, sha256, step, uploadFile, webUrl } from './smoke-http.ts';

/** The document given a second version, and what its first version held. */
export interface Versioned {
  documentId: string;
  firstSha256: string;
}

/** Adds a version to a document through the web port, the Change note first, then the file. */
export async function addVersion(
  cookie: string,
  documentId: string,
  file: { name: string; bytes: Buffer },
  changeNote: string,
): Promise<number> {
  const form = new FormData();
  form.append('changeNote', changeNote);
  form.append('file', new Blob([file.bytes], { type: 'application/octet-stream' }), file.name);
  const response = await fetch(`${webUrl}/api/v1/documents/${documentId}/versions`, {
    method: 'POST',
    headers: { cookie },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  await response.body?.cancel();
  return response.status;
}

/** Restores version `number` of a document through the web port; its status and new version number. */
async function restoreVersion(
  cookie: string,
  documentId: string,
  number: number,
): Promise<{ status: number; versionNumber: unknown }> {
  const response = await fetch(
    `${webUrl}/api/v1/documents/${documentId}/versions/${String(number)}/restore`,
    { method: 'POST', headers: { cookie }, signal: AbortSignal.timeout(60_000) },
  );
  const body = (await response.json()) as { versionNumber?: unknown };
  return { status: response.status, versionNumber: body.versionNumber };
}

/**
 * Adds a small version 2 (a 4 KB PDF named `name`) to a document whose only version is 1, runs
 * `meanwhile` (checks in between, if any), then restores version 1 as version 3. `where` ends each
 * step's name, such as " on S3". Each call is sent once: trying again would add more versions.
 */
export async function addThenRestoreFirst(
  cookie: string,
  documentId: string,
  {
    name,
    where = '',
    meanwhile,
  }: { name: string; where?: string; meanwhile?: () => Promise<void> },
): Promise<void> {
  await step(
    `POST /api/v1/documents/{id}/versions adds version 2${where}`,
    async () => {
      const small = { name, bytes: realPdf(4096) };
      expectEqual(await addVersion(cookie, documentId, small, ''), 201, 'POST /versions status');
    },
    0,
  );
  await meanwhile?.();
  await step(
    `POST /api/v1/documents/{id}/versions/1/restore restores version 1${where} as version 3`,
    async () => {
      expectEqual(
        await restoreVersion(cookie, documentId, 1),
        { status: 201, versionNumber: 3 },
        'POST /versions/1/restore',
      );
    },
    0,
  );
}

/**
 * Before the api restart: on the 20 MB document, adds a small second version, then restores
 * version 1 as version 3.
 */
export async function restoreBigFile(cookie: string, documentId: string): Promise<void> {
  await addThenRestoreFirst(cookie, documentId, {
    name: 'smoke-20-mb small.pdf',
    where: ' of the 20 MB file',
  });
}

/** The 20 MB document's history still shows version 3 restored from 1, over a small version 2. */
export async function restoreIsKept(cookie: string, documentId: string): Promise<void> {
  await step(
    'the history still shows version 3 restored from 1 after the api restarts',
    async () => {
      const answer = await get(`/api/v1/documents/${documentId}/versions`, cookie);
      expectEqual(answer.status, 200, 'GET /versions status');
      const { items } = JSON.parse(answer.body) as {
        items: { number: number; restoredFrom: number | null; sizeBytes: number }[];
      };
      expectEqual(
        items.map(({ number, restoredFrom, sizeBytes }) => ({ number, restoredFrom, sizeBytes })),
        [
          { number: 3, restoredFrom: 1, sizeBytes: 20 * 1024 * 1024 },
          { number: 2, restoredFrom: null, sizeBytes: 4096 },
          { number: 1, restoredFrom: null, sizeBytes: 20 * 1024 * 1024 },
        ],
        'history',
      );
    },
  );
}

/**
 * Before the api restart: uploads a small PDF, adds a second version with the Change note "Signed
 * copy" as the owner, and checks the Viewer's version is refused with 403.
 */
export async function addSecondVersion(cookie: string, viewerCookie: string): Promise<Versioned> {
  const first = realPdf(4096);
  const second = { name: 'smoke-lease signed.pdf', bytes: realPdf(5120) };
  let documentId = '';
  // Sent once: trying again would add more versions.
  await step(
    'POST /api/v1/documents/{id}/versions adds version 2 with a Change note; a Viewer gets 403',
    async () => {
      const uploaded = await uploadFile(cookie, 'smoke-lease.pdf', first);
      expectEqual(uploaded.status, 201, 'POST /api/v1/documents status');
      documentId = uploaded.document.id;
      expectEqual(
        await addVersion(cookie, documentId, second, 'Signed copy'),
        201,
        'POST /versions status',
      );
      expectEqual(
        await addVersion(viewerCookie, documentId, second, ''),
        403,
        "a Viewer's POST /versions status",
      );
    },
    0,
  );
  return { documentId, firstSha256: sha256(first) };
}

/**
 * After the api restart: the history lists version 2 (with its Change note) then version 1, and
 * version 1 downloads byte for byte.
 */
export async function versionsAreKept(cookie: string, versioned: Versioned): Promise<void> {
  const { documentId, firstSha256 } = versioned;
  await step(
    'GET /api/v1/documents/{id}/versions lists 2 then 1 after the api restarts',
    async () => {
      const answer = await get(`/api/v1/documents/${documentId}/versions`, cookie);
      expectEqual(answer.status, 200, 'GET /versions status');
      const { items } = JSON.parse(answer.body) as {
        items: { number: number; changeNote: string }[];
      };
      expectEqual(
        items.map(({ number, changeNote }) => ({ number, changeNote })),
        [
          { number: 2, changeNote: 'Signed copy' },
          { number: 1, changeNote: '' },
        ],
        'history',
      );
    },
  );
  await step('version 1 still downloads byte for byte after the api restarts', async () => {
    const download = await downloadFile(cookie, documentId, 1);
    expectEqual(
      { status: download.status, sha256: download.sha256 },
      { status: 200, sha256: firstSha256 },
      'GET /versions/1/download',
    );
  });
}
