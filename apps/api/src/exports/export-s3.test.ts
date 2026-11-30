import { realPdf } from '@paperstack/config/test-files';
import { createS3Storage, type S3StorageSettings } from '@paperstack/storage';
import { startTestGarage, type TestGarage } from '@paperstack/storage/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { day } from '../clock/days.js';
import type { RunningWorker } from '../start-worker.js';
import {
  asCookie,
  cancelWhileBuilding,
  downloadExport,
  getExport,
  readZip,
  startFolderExport,
  waitForExport,
} from '../testing/exports.js';
import { callApi } from '../testing/folder-access.js';
import { SkippingClock } from '../testing/test-clock.js';
import { startTestWorker } from '../testing/test-worker.js';
import { s3Env } from '../testing/s3-env.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';

describe('exporting a folder with files kept in an S3 bucket', () => {
  let garage: TestGarage;
  let bucket: S3StorageSettings;
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let worker: RunningWorker;
  let storage: WatchedStorage;
  const clock = new SkippingClock();

  beforeAll(async () => {
    garage = await startTestGarage();
    bucket = await garage.freshBucket();
    harness = await startUploadHarness({ env: s3Env(bucket) });
    storage = new WatchedStorage(createS3Storage(bucket));
    worker = await startTestWorker({
      ...harness,
      storage,
      clock,
      env: s3Env(bucket),
      exportTimings: { firstRetryMs: 50, sweepEveryMs: 100 },
    });
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
    await garage.stop();
  });

  it('streams the ZIP into the bucket under exports/<organization>/<export> and downloads it', async () => {
    const folder = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Leases',
      parentId: null,
    });
    const folderId = (JSON.parse(folder.text) as { id: string }).id;
    const bytes = realPdf(300 * 1024 + 3);
    await harness.upload([filePart('Lease.pdf', bytes)], `?folder=${folderId}`);

    const started = await startFolderExport(harness.url, asCookie(harness.cookie), folderId);
    const id = String(started.body.id);
    const ready = await waitForExport(harness.url, asCookie(harness.cookie), id);
    const download = await downloadExport(harness.url, asCookie(harness.cookie), id);
    const entries = await readZip(Buffer.from(await download.arrayBuffer()));

    expect(ready.state).toBe('ready');
    expect(await garage.objectNames(bucket.bucket)).toContain(
      `exports/${harness.owner.organizationId}/${id}`,
    );
    const lease = entries.find(({ path }) => path.endsWith('/files/Leases/Lease.pdf'));
    expect(lease?.bytes.equals(bytes)).toBe(true);
  });

  it('deletes the half-built ZIP of an export cancelled while it is built', async () => {
    const folder = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Deeds',
      parentId: null,
    });
    const folderId = (JSON.parse(folder.text) as { id: string }).id;
    for (const size of [200 * 1024, 200 * 1024 + 1]) {
      await harness.upload(
        [filePart(`Deed ${String(size)}.pdf`, realPdf(size))],
        `?folder=${folderId}`,
      );
    }

    const { id, cancelled, bytesSent } = await cancelWhileBuilding(
      harness.url,
      asCookie(harness.cookie),
      storage,
      async () =>
        String((await startFolderExport(harness.url, asCookie(harness.cookie), folderId)).body.id),
    );

    expect(cancelled).toMatchObject({ status: 200, body: { state: 'cancelled' } });
    // It stopped after the first deed, before the second was written.
    expect(bytesSent).toBeGreaterThan(200 * 1024);
    expect(bytesSent).toBeLessThan(2 * 200 * 1024);
    expect(await garage.objectNames(bucket.bucket)).not.toContain(
      `exports/${harness.owner.organizationId}/${id}`,
    );
  });

  it('leaves no object in the bucket once an export fails its 3 tries', async () => {
    const folder = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Bonds',
      parentId: null,
    });
    const folderId = (JSON.parse(folder.text) as { id: string }).id;
    await harness.upload([filePart('Bond.pdf', realPdf(2048))], `?folder=${folderId}`);
    let stored = 0;
    // Each try's ZIP reaches the bucket, then storage fails.
    storage.afterUpload = (key) => {
      if (!key.startsWith('exports/')) return Promise.resolve();
      stored += 1;
      return Promise.reject(new Error('the bucket answered 500'));
    };

    const started = await startFolderExport(harness.url, asCookie(harness.cookie), folderId);
    const id = String(started.body.id);
    const failed = await waitForExport(harness.url, asCookie(harness.cookie), id);
    storage.unwatch();

    expect(failed).toMatchObject({ state: 'failed', problem: 'something went wrong' });
    expect(stored).toBe(3);
    expect(await garage.objectNames(bucket.bucket)).not.toContain(
      `exports/${harness.owner.organizationId}/${id}`,
    );
  });

  it('resumes a download with a Range request and deletes the ZIP from the bucket 7 days after ready', async () => {
    const folder = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Wills',
      parentId: null,
    });
    const folderId = (JSON.parse(folder.text) as { id: string }).id;
    await harness.upload([filePart('Will.pdf', realPdf(3000))], `?folder=${folderId}`);
    const owner = asCookie(harness.cookie);
    const started = await startFolderExport(harness.url, owner, folderId);
    const id = String(started.body.id);
    await waitForExport(harness.url, owner, id);
    const whole = Buffer.from(await (await downloadExport(harness.url, owner, id)).arrayBuffer());
    const rest = await fetch(`${harness.url}/api/v1/exports/${id}/download`, {
      headers: { ...owner, range: 'bytes=500-' },
    });

    expect(rest.status).toBe(206);
    expect(rest.headers.get('content-range')).toBe(
      `bytes 500-${String(whole.length - 1)}/${String(whole.length)}`,
    );
    expect(Buffer.from(await rest.arrayBuffer()).equals(whole.subarray(500))).toBe(true);

    clock.skip(7 * day + 60_000);
    for (let tries = 0; tries < 100; tries++) {
      if ((await getExport(harness.url, owner, id)).body.state === 'expired') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    expect((await getExport(harness.url, owner, id)).body.state).toBe('expired');
    expect(await garage.objectNames(bucket.bucket)).not.toContain(
      `exports/${harness.owner.organizationId}/${id}`,
    );
    expect((await downloadExport(harness.url, owner, id)).status).toBe(410);
  });
});
