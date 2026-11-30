import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { createLocalStorage } from '@paperstack/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { day } from '../clock/days.js';
import type { RunningWorker } from '../start-worker.js';
import {
  asCookie,
  cancelWhileBuilding,
  type Caller,
  downloadExport,
  getExport,
  listExports,
  startFolderExport,
  waitForExport,
} from '../testing/exports.js';
import { callApi } from '../testing/folder-access.js';
import { SkippingClock } from '../testing/test-clock.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { WatchedStorage } from '../testing/watched-storage.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Waits (up to about 10 seconds) until `check` holds, answering its last value. */
async function eventually<T>(read: () => Promise<T>, check: (value: T) => boolean): Promise<T> {
  let value = await read();
  for (let tries = 0; tries < 100 && !check(value); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    value = await read();
  }
  return value;
}

describe('an export is kept 7 days, its record 30 days', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let storage: WatchedStorage;
  const clock = new SkippingClock();
  let folderId: string;

  beforeAll(async () => {
    harness = await startUploadHarness({ clock });
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({
      ...harness,
      storage,
      clock,
      exportTimings: { firstRetryMs: 50, sweepEveryMs: 100 },
    });
    const folder = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Receipts',
      parentId: null,
    });
    folderId = (JSON.parse(folder.text) as { id: string }).id;
    await harness.upload([filePart('Receipt.pdf', realPdf(4000))], `?folder=${folderId}`);
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** Starts an export of Receipts as `caller` and waits until it is no longer live. */
  async function built(caller: Caller) {
    const started = await startFolderExport(harness.url, caller, folderId);
    return waitForExport(harness.url, caller, String(started.body.id));
  }

  const zipKey = (id: string) => `exports/${harness.owner.organizationId}/${id}`;
  const stored = (id: string) =>
    createLocalStorage({ root: harness.storageFolder }).has(zipKey(id));
  const listed = async (caller: Caller) =>
    ((await listExports(harness.url, caller)).body.items as { id: string }[]).map(({ id }) => id);

  it('keeps a ready export until 7 days after it was ready, then deletes its ZIP and answers "expired"', async () => {
    const owner = asCookie(harness.cookie);
    const ready = await built(owner);
    const read = (await getExport(harness.url, owner, ready.id)).body;
    const readyAt = new Date(String(read.readyAt)).getTime();

    expect(read.keepUntil).toBe(new Date(readyAt + 7 * day).toISOString());
    expect((await listExports(harness.url, owner)).body.items).toContainEqual(
      expect.objectContaining({ id: ready.id, keepUntil: read.keepUntil }),
    );

    clock.skip(7 * day - 60_000);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await getExport(harness.url, owner, ready.id)).body.state).toBe('ready');
    expect(await stored(ready.id)).toBe(true);

    clock.skip(2 * 60_000);
    const expired = await eventually(
      async () => (await getExport(harness.url, owner, ready.id)).body,
      (answer) => answer.state === 'expired',
    );
    const download = await downloadExport(harness.url, owner, ready.id);

    expect(expired).toMatchObject({ state: 'expired', keepUntil: read.keepUntil });
    expect(await stored(ready.id)).toBe(false);
    expect(download.status).toBe(410);
    expect(await download.json()).toMatchObject({ code: 'export_expired' });
  });

  it('resumes a download cut off partway with a Range request, giving the same ZIP', async () => {
    const owner = asCookie(harness.cookie);
    const ready = await built(owner);
    const full = await downloadExport(harness.url, owner, ready.id);
    const whole = Buffer.from(await full.arrayBuffer());
    const size = whole.length;
    // The first download breaks after 1000 bytes; the client asks for the rest.
    const cut = whole.subarray(0, 1000);
    const askRange = (range: string, more: Record<string, string> = {}) =>
      fetch(`${harness.url}/api/v1/exports/${ready.id}/download`, {
        headers: { ...owner, range, ...more },
      });

    const rest = await askRange('bytes=1000-', { 'if-range': String(full.headers.get('etag')) });
    const resumed = Buffer.concat([cut, Buffer.from(await rest.arrayBuffer())]);
    const tail = await askRange('bytes=-10');
    const changed = await askRange('bytes=1000-', { 'if-range': '"some other file"' });
    const past = await askRange(`bytes=${String(size)}-`);

    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(rest.status).toBe(206);
    expect(rest.headers.get('accept-ranges')).toBe('bytes');
    expect(rest.headers.get('content-range')).toBe(
      `bytes 1000-${String(size - 1)}/${String(size)}`,
    );
    expect(rest.headers.get('content-length')).toBe(String(size - 1000));
    expect(rest.headers.get('content-disposition')).toBe(full.headers.get('content-disposition'));
    for (const name of ['x-content-type-options', 'content-security-policy', 'cache-control']) {
      expect(rest.headers.get(name)).toBe(full.headers.get(name));
    }
    expect(resumed.equals(whole)).toBe(true);
    expect(tail.status).toBe(206);
    expect(Buffer.from(await tail.arrayBuffer()).equals(whole.subarray(-10))).toBe(true);
    expect(changed.status).toBe(200);
    expect(Buffer.from(await changed.arrayBuffer()).equals(whole)).toBe(true);
    expect(past.status).toBe(416);
    expect(past.headers.get('content-range')).toBe(`bytes */${String(size)}`);
    expect(await past.json()).toMatchObject({ code: 'export_range_not_satisfiable' });
  });

  it('removes expired, cancelled and failed exports 30 days after they finished, leaving no file', async () => {
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    const mo = asCookie(await signIn(harness.url, person));
    const expiring = await built(mo);
    const { id: cancelled } = await cancelWhileBuilding(harness.url, mo, storage, async () =>
      String((await startFolderExport(harness.url, mo, folderId)).body.id),
    );
    storage.afterUpload = (key) =>
      key.startsWith('exports/')
        ? Promise.reject(new Error('ENOSPC: no space left'))
        : Promise.resolve();
    const failed = await built(mo);
    storage.unwatch();
    // A cancelled export's ZIP the api could not delete at once is deleted with its record.
    const leftover = join(harness.storageFolder, zipKey(cancelled));
    await mkdir(dirname(leftover), { recursive: true });
    await writeFile(leftover, 'PK half');

    expect(failed.state).toBe('failed');
    expect(await stored(failed.id)).toBe(false);
    expect(await listed(mo)).toEqual([failed.id, cancelled, expiring.id]);

    clock.skip(8 * day);
    await eventually(
      async () => (await getExport(harness.url, mo, expiring.id)).body.state,
      (state) => state === 'expired',
    );
    expect(await listed(mo)).toEqual([failed.id, cancelled, expiring.id]);

    clock.skip(23 * day);
    // A session lasts less than a month: Mo signs in again.
    const moAgain = asCookie(await signIn(harness.url, person));
    const left = await eventually(
      () => listed(moAgain),
      (ids) => ids.length === 0,
    );

    expect(left).toEqual([]);
    expect((await getExport(harness.url, moAgain, expiring.id)).status).toBe(404);
    for (const id of [expiring.id, cancelled, failed.id]) expect(await stored(id)).toBe(false);
  });
});
