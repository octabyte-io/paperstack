import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import {
  addWaitingExport,
  asCookie,
  builtZip,
  getExport,
  startFolderExport,
  waitForExport,
} from '../testing/exports.js';
import { errno } from '../testing/faulty-storage.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { WatchedStorage } from '../testing/watched-storage.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** A short wait between an export's tries, so three tries take well under a second. */
const exportTimings = { firstRetryMs: 50 };

/** `left out.csv` of `rows` (title, folder, reason), as the ZIP holds it. */
const leftOutCsv = (rows: readonly (readonly string[])[]) =>
  `\uFEFF${[['Title', 'Folder', 'Reason'], ...rows]
    .map((row) => row.map((cell) => `"${cell}"`).join(','))
    .join('\r\n')}\r\n`;

describe('an export survives changes while it runs, missing files and failures', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let ali: { userId: string; cookie: string };

  beforeAll(async () => {
    harness = await startUploadHarness();
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({ ...harness, storage, exportTimings });
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Ali Khan',
      email: 'ali@example.com',
    });
    ali = { userId: person.userId, cookie: await signIn(harness.url, person) };
  });

  afterEach(() => {
    storage.unwatch();
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** Makes a folder at the top as the Owner and answers its id. */
  async function folder(name: string): Promise<string> {
    const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId: null,
    });
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  /** Uploads `bytes` as `<title>.pdf` into folder `folderId` as the Owner and answers the document's id. */
  async function upload(title: string, folderId: string, bytes: Buffer): Promise<string> {
    const answer = await harness.upload([filePart(`${title}.pdf`, bytes)], `?folder=${folderId}`);
    return String(answer.body.id);
  }

  /** Where document `documentId`'s current file is stored. */
  async function storageKeyOf(documentId: string): Promise<string> {
    const [version] = await harness.sql(
      'select storage_key from document_versions where document_id = $1 order by version_number desc limit 1',
      [documentId],
    );
    return String(version?.storage_key);
  }

  /**
   * Waits until the worker's thumbnail and file text jobs have read document `documentId`'s file,
   * so the next read of it is the export's.
   */
  async function readByOtherJobs(documentId: string): Promise<void> {
    for (let tries = 0; tries < 300; tries++) {
      const [row] = await harness.sql(
        `select (v.thumbnail_key is not null or v.thumbnail_failed_at is not null)
                and exists (select 1 from document_version_texts t
                            where t.version_id = v.id and t.source = 'file') as done
         from document_versions v where v.document_id = $1`,
        [documentId],
      );
      if (row?.done === true) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`The jobs of document ${documentId} did not finish within 30 seconds.`);
  }

  /** Export files and half-written uploads left in local storage. */
  const exportFiles = async () => [
    ...(await readdir(join(harness.storageFolder, 'exports', harness.owner.organizationId)).catch(
      () => [],
    )),
    ...(await readdir(join(harness.storageFolder, '.tmp')).catch(() => [])),
  ];

  /** How many times export `id` was tried. */
  const triesOf = async (id: string) =>
    Number((await harness.sql('select tries from exports where id = $1', [id]))[0]?.tries);

  /**
   * Holds the next export's ZIP before its first byte is stored, right after its frozen moment.
   * `reached` resolves once it is held, and `resume` lets it go on.
   */
  function pauseAfterFrozenMoment() {
    const reached = Promise.withResolvers<undefined>();
    const held = Promise.withResolvers<undefined>();
    let once = false;
    storage.beforeUpload = async (key) => {
      if (!key.startsWith('exports/') || once) return;
      once = true;
      reached.resolve(undefined);
      await held.promise;
    };
    return {
      reached: reached.promise,
      resume: () => {
        held.resolve(undefined);
      },
    };
  }

  it('shows everything as at the frozen moment, and leaves out a document deleted for good and a damaged file', async () => {
    const clients = await folder('Clients');
    const archive = await folder('Archive');
    const files = {
      renamed: realPdf(3001),
      moved: realPdf(3002),
      trashed: realPdf(3003),
      hidden: realPdf(3004),
      deleted: realPdf(3005),
      damaged: realPdf(3006),
      // Larger than what is checked in memory: read once to check it, then again to write it.
      large: realPdf(9 * 1024 * 1024),
    };
    const ids = {
      renamed: await upload('Renamed', clients, files.renamed),
      moved: await upload('Moved', clients, files.moved),
      trashed: await upload('Trashed', clients, files.trashed),
      hidden: await upload('Hidden', clients, files.hidden),
      deleted: await upload('Deleted', clients, files.deleted),
      damaged: await upload('Damaged', clients, files.damaged),
      large: await upload('Large', clients, files.large),
    };
    const paused = pauseAfterFrozenMoment();

    const started = await startFolderExport(harness.url, asCookie(ali.cookie), clients);
    const id = String(started.body.id);
    await paused.reached;
    const frozen = (await getExport(harness.url, asCookie(ali.cookie), id)).body;
    const owner = (method: string, path: string, body?: unknown) =>
      callApi(harness.url, harness.cookie, method, path, body);
    const renamed = await owner('PATCH', `/api/v1/documents/${ids.renamed}`, {
      title: 'Renamed later',
    });
    const moved = await owner('PATCH', `/api/v1/documents/${ids.moved}`, { folderId: archive });
    const trashed = await owner('DELETE', `/api/v1/documents/${ids.trashed}`);
    await limitDocument(harness.url, harness.cookie, ids.hidden, []);
    await owner('DELETE', `/api/v1/documents/${ids.deleted}`);
    // The export is still held: the delete answers without waiting for it.
    const deletedForGood = await owner('DELETE', `/api/v1/trash/${ids.deleted}`);
    const damagedKey = await storageKeyOf(ids.damaged);
    await writeFile(join(harness.storageFolder, damagedKey), realPdf(3006));
    paused.resume();
    const { built, entries } = await builtZip(harness.url, asCookie(ali.cookie), id);

    expect([renamed.status, moved.status, trashed.status, deletedForGood.status]).toEqual([
      200, 200, 204, 204,
    ]);
    expect(frozen.asOf).toEqual(expect.any(String));
    expect(built).toMatchObject({
      state: 'ready',
      asOf: frozen.asOf,
      documentCount: 5,
      documentsDone: 5,
      leftOutCount: 2,
    });
    const top = `PaperStack export - Clients - ${String(frozen.asOf).slice(0, 10)}`;
    const inZip = new Map(entries.map(({ path, bytes }) => [path, bytes]));
    expect(entries.map(({ path }) => path)).toEqual([
      `${top}/`,
      `${top}/files/`,
      `${top}/files/Clients/`,
      `${top}/text/`,
      `${top}/text/Clients/`,
      `${top}/files/Clients/Renamed.pdf`,
      `${top}/files/Clients/Moved.pdf`,
      `${top}/files/Clients/Trashed.pdf`,
      `${top}/files/Clients/Hidden.pdf`,
      `${top}/files/Clients/Large.pdf`,
      `${top}/documents.csv`,
      `${top}/export.json`,
      `${top}/left out.csv`,
      `${top}/READ ME.txt`,
    ]);
    for (const [title, bytes] of [
      ['Renamed', files.renamed],
      ['Moved', files.moved],
      ['Trashed', files.trashed],
      ['Hidden', files.hidden],
      ['Large', files.large],
    ] as const) {
      expect(inZip.get(`${top}/files/Clients/${title}.pdf`)?.equals(bytes)).toBe(true);
    }
    expect(inZip.get(`${top}/left out.csv`)?.toString('utf8')).toBe(
      leftOutCsv([
        ['Deleted', 'Clients', 'Deleted while the export ran'],
        ['Damaged', 'Clients', 'File missing or damaged'],
      ]),
    );
    // Each document with a file in the ZIP, as at the frozen moment; none whose file vanished.
    const documentsCsv = inZip.get(`${top}/documents.csv`)?.toString('utf8') ?? '';
    expect(
      documentsCsv
        .split('\r\n')
        .slice(1, -1)
        .map((line) => line.split('","')[1]),
    ).toEqual(['Renamed', 'Moved', 'Trashed', 'Hidden', 'Large']);
    // export.json says the same: the documents written, then every one left out.
    const json = JSON.parse(inZip.get(`${top}/export.json`)?.toString('utf8') ?? '{}') as {
      documents: { title: string }[];
      leftOut: unknown[];
    };
    expect(json.documents.map(({ title }) => title)).toEqual([
      'Renamed',
      'Moved',
      'Trashed',
      'Hidden',
      'Large',
    ]);
    expect(json.leftOut).toEqual([
      { title: 'Deleted', folder: 'Clients', reason: 'deleted_while_running' },
      { title: 'Damaged', folder: 'Clients', reason: 'missing_or_damaged' },
    ]);
    // So does the read-me, counting them.
    const readMe = (inZip.get(`${top}/READ ME.txt`)?.toString('utf8') ?? '').split('\r\n');
    expect(readMe).toEqual(
      expect.arrayContaining([
        'Documents in files/: 5',
        'Files in files/: 5 (one per version)',
        'Left out: 2 (listed in left out.csv)',
        '- Documents deleted for good while the export ran: 1. Each is named in left out.csv.',
        '- Files missing or damaged in storage: 1. Each is named in left out.csv; whoever runs the server can check its storage.',
      ]),
    );
  });

  it('starts a try that fails partway again from scratch, from a new frozen moment, deleting the half-built file', async () => {
    const leases = await folder('Leases');
    const first = await upload('Lease A', leases, realPdf(2001));
    const second = await upload('Lease B', leases, realPdf(2002));
    const secondKey = await storageKeyOf(second);
    await readByOtherJobs(second);
    const before = await exportFiles();
    const paused = pauseAfterFrozenMoment();
    let broke = false;
    storage.beforeDownload = (key) => {
      if (key !== secondKey || broke) return Promise.resolve();
      broke = true;
      return Promise.reject(new Error('storage connection reset'));
    };

    const started = await startFolderExport(harness.url, asCookie(harness.cookie), leases);
    const id = String(started.body.id);
    await paused.reached;
    const firstTry = (await getExport(harness.url, asCookie(harness.cookie), id)).body;
    // Made after the first try's frozen moment: only a new frozen moment shows it.
    await callApi(harness.url, harness.cookie, 'PATCH', `/api/v1/documents/${first}`, {
      title: 'Lease A renamed',
    });
    paused.resume();
    const { built, entries } = await builtZip(harness.url, asCookie(harness.cookie), id);

    expect(broke).toBe(true);
    // The first try wrote Lease A into its ZIP before it broke.
    expect(storage.bytesSent.get(`exports/${harness.owner.organizationId}/${id}`)).toBeGreaterThan(
      0,
    );
    expect(built.state).toBe('ready');
    expect(await triesOf(id)).toBe(2);
    expect(Date.parse(String(built.asOf))).toBeGreaterThan(Date.parse(String(firstTry.asOf)));
    // Paths inside the top folder.
    expect(entries.map(({ path }) => path.replace(/^[^/]+\//u, ''))).toEqual([
      '',
      'files/',
      'files/Leases/',
      'text/',
      'text/Leases/',
      'files/Leases/Lease A renamed.pdf',
      'files/Leases/Lease B.pdf',
      'documents.csv',
      'export.json',
      'left out.csv',
      'READ ME.txt',
    ]);
    // Only the finished ZIP is new: nothing of the first try is left, not even a half-written upload.
    expect((await exportFiles()).sort()).toEqual([...before, id].sort());
  });

  it('marks an export failed after 3 tries with "storage is full", deleting every half-built file', async () => {
    const deeds = await folder('Deeds');
    await upload('Deed', deeds, realPdf(4001));
    let stored = 0;
    // Each try's ZIP is stored, then storage says it is full.
    storage.afterUpload = (key) => {
      if (!key.startsWith('exports/')) return Promise.resolve();
      stored += 1;
      return Promise.reject(errno('ENOSPC'));
    };

    const started = await startExportAsAli(deeds);
    const failed = await waitForExport(harness.url, asCookie(ali.cookie), started);

    expect(failed).toMatchObject({ state: 'failed', problem: 'storage is full' });
    expect(stored).toBe(3);
    expect(await triesOf(started)).toBe(3);
    expect(await exportFiles()).not.toContain(started);
  });

  it('marks an export failed with "storage could not be reached" when stored files can never be read', async () => {
    const wills = await folder('Wills');
    await upload('Will', wills, realPdf(5001));
    storage.beforeDownload = () => Promise.reject(errno('ECONNREFUSED'));

    const started = await startExportAsAli(wills);
    const failed = await waitForExport(harness.url, asCookie(ali.cookie), started);

    expect(failed).toMatchObject({ state: 'failed', problem: 'storage could not be reached' });
    expect(await triesOf(started)).toBe(3);
    expect(await exportFiles()).not.toContain(started);
  });

  it('fails at once, without more tries, an export whose folder was deleted or hidden before it began', async () => {
    const blocker = await folder('Ledgers');
    await upload('Ledger', blocker, realPdf(6001));
    const deleted = await folder('Old cases');
    const hidden = await folder('Board');
    const mo = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Mo Diaz',
      email: 'mo@example.com',
    });
    const moCookie = await signIn(harness.url, mo);
    // The Owner's export holds the queue, so the two below wait while their folders change.
    const paused = pauseAfterFrozenMoment();
    const held = String(
      (await startFolderExport(harness.url, asCookie(harness.cookie), blocker)).body.id,
    );
    await paused.reached;
    const ofDeleted = await startExportAsAli(deleted);
    const ofHidden = String(
      (await startFolderExport(harness.url, asCookie(moCookie), hidden)).body.id,
    );
    expect(
      (await callApi(harness.url, harness.cookie, 'DELETE', `/api/v1/folders/${deleted}`)).status,
    ).toBe(204);
    await limitFolder(harness.url, harness.cookie, hidden, []);
    paused.resume();

    expect((await waitForExport(harness.url, asCookie(harness.cookie), held)).state).toBe('ready');
    const gone = 'the folder was deleted or you can no longer see it';
    expect(await waitForExport(harness.url, asCookie(ali.cookie), ofDeleted)).toMatchObject({
      state: 'failed',
      problem: gone,
    });
    expect(await waitForExport(harness.url, asCookie(moCookie), ofHidden)).toMatchObject({
      state: 'failed',
      problem: gone,
    });
    expect(await triesOf(ofDeleted)).toBe(1);
    expect(await triesOf(ofHidden)).toBe(1);
  });

  it('takes up an export left running by a crashed worker as the next worker starts, and gives up on one that crashed on its last try', async () => {
    const crashedOnce = await addWaitingExport(harness);
    const crashedThrice = await addWaitingExport(harness);
    const exportsFolder = join(harness.storageFolder, 'exports', harness.owner.organizationId);
    await mkdir(exportsFolder, { recursive: true });
    for (const [id, tries] of [
      [crashedOnce, 1],
      [crashedThrice, 3],
    ] as const) {
      await harness.sql(`update exports set state = 'running', tries = $2 where id = $1`, [
        id,
        tries,
      ]);
      await writeFile(join(exportsFolder, id), 'PK half-built');
    }

    const next = await startTestWorker({ ...harness, exportTimings });
    try {
      const ready = await waitForExport(harness.url, asCookie(harness.cookie), crashedOnce);
      const failed = await waitForExport(harness.url, asCookie(harness.cookie), crashedThrice);

      expect(ready.state).toBe('ready');
      expect(await triesOf(crashedOnce)).toBe(2);
      expect(failed).toMatchObject({ state: 'failed', problem: 'something went wrong' });
      expect(await exportFiles()).toContain(crashedOnce);
      expect(await exportFiles()).not.toContain(crashedThrice);
    } finally {
      await next.close();
    }
  });

  /** Starts Ali's export of folder `folderId` and answers its id. */
  async function startExportAsAli(folderId: string): Promise<string> {
    return String((await startFolderExport(harness.url, asCookie(ali.cookie), folderId)).body.id);
  }
});
