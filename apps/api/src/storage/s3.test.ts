import { realPdf } from '@paperstack/config/test-files';
import { createS3Storage } from '@paperstack/storage';
import { startTestGarage } from '@paperstack/storage/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { logoClient, logoIdOf, solidPng } from '../testing/logos.js';
import { s3Env } from '../testing/s3-env.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

/** A Garage, and an api keeping its files in a fresh bucket there; `stop` removes both. */
async function startS3Api() {
  const garage = await startTestGarage();
  const bucket = await garage.freshBucket();
  const harness = await startUploadHarness({ env: s3Env(bucket) }).catch(async (error: unknown) => {
    await garage.stop();
    throw error;
  });
  return {
    garage,
    bucket,
    harness,
    async ready() {
      const response = await fetch(`${harness.url}/api/ready`);
      return { status: response.status, body: await response.text() };
    },
    async stop() {
      try {
        await harness.stop();
      } finally {
        await garage.stop();
      }
    },
  };
}

describe('keeping files in an S3 bucket', () => {
  let s3: Awaited<ReturnType<typeof startS3Api>>;

  beforeAll(async () => {
    s3 = await startS3Api();
  });

  afterAll(async () => {
    await s3.stop();
  });

  it('reports the storage ok while the bucket answers', async () => {
    expect(await s3.ready()).toEqual({
      status: 200,
      body: '{"status":"ok","checks":{"database":"ok","storage":"ok","queue":"ok"}}',
    });
  });

  it('keeps an upload in the bucket under its storage key and downloads the same bytes', async () => {
    const { harness } = s3;
    const bytes = realPdf(64 * 1024 + 7);

    const upload = await harness.upload([filePart('Lease.pdf', bytes)]);
    const download = await fetch(
      `${harness.url}/api/v1/documents/${String(upload.body.id)}/download`,
      { headers: { cookie: harness.cookie } },
    );

    expect(upload.status).toBe(201);
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.arrayBuffer()).equals(bytes)).toBe(true);
    const [version] = await harness.sql(
      'select storage_key from document_versions where document_id = $1',
      [upload.body.id],
    );
    expect(await s3.garage.objectNames(s3.bucket.bucket)).toEqual([version?.storage_key]);
  });

  it('keeps the logo in the bucket through upload, replace and remove', async () => {
    const { harness } = s3;
    const logos = logoClient(harness);
    const logoObjects = async () =>
      (await s3.garage.objectNames(s3.bucket.bucket)).filter((name) => name.includes('/logos/'));

    const first = await logos.upload(await solidPng(10, 10));
    const key = `${harness.owner.organizationId}/logos/${logoIdOf(first.body.logoUrl)}`;
    expect(await logoObjects()).toEqual([key]);
    const stored = await createS3Storage(s3.bucket).download(key);
    const { response, bytes } = await logos.fetch(String(first.body.logoUrl));
    expect(response.status).toBe(200);
    expect(bytes.equals(Buffer.concat(await stored.stream.toArray()))).toBe(true);
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');

    const second = await logos.upload(await solidPng(20, 20));
    // The old file waits to be deleted, then the background clean-up deletes it.
    await expect
      .poll(logoObjects)
      .toEqual([`${harness.owner.organizationId}/logos/${logoIdOf(second.body.logoUrl)}`]);

    expect((await logos.remove()).status).toBe(204);
    await expect.poll(logoObjects).toEqual([]);
  });

  it('refuses to start, naming the bucket but never the secret key, when the bucket refuses the keys', async () => {
    const wrongSecret = 'f'.repeat(64);

    const failure: unknown = await startApi(
      testApiEnv(s3.harness.databaseUrl, s3Env({ ...s3.bucket, secretAccessKey: wrongSecret })),
    ).catch((error: unknown) => error);

    expect(failure).toMatchObject({ name: 'StorageUnusableError' });
    expect((failure as Error).message).toContain(`S3 bucket ${s3.bucket.bucket}`);
    expect((failure as Error).message).not.toContain(wrongSecret);
  });
});

describe('keeping files in an S3 bucket when the storage server stops', () => {
  let s3: Awaited<ReturnType<typeof startS3Api>>;

  beforeAll(async () => {
    s3 = await startS3Api();
  });

  afterAll(async () => {
    await s3.stop();
  });

  it('reports the storage down, with no details', async () => {
    await s3.garage.stop();

    expect(await s3.ready()).toEqual({
      status: 503,
      body: '{"status":"down","checks":{"database":"ok","storage":"down","queue":"ok"}}',
    });
  });
});
