import { createHash, randomBytes } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { type AddressInfo, createServer } from 'node:net';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { HeadBucketCommand, ListMultipartUploadsCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createS3Storage } from './s3-storage.js';
import { StorageNotFoundError } from './storage-provider.js';
import { startTestGarage, type TestGarage } from './testing/garage.js';
import { describeStorageContract } from './testing/storage-contract.js';

let garage: TestGarage;

beforeAll(async () => {
  garage = await startTestGarage();
});

afterAll(async () => {
  await garage.stop();
});

/** Settings whose secret key Garage does not know. */
async function wrongSecretSettings() {
  return { ...(await garage.freshBucket()), secretAccessKey: 'f'.repeat(64) };
}

/** Unfinished multipart uploads: the only thing S3 keeps besides stored objects. */
async function unfinishedUploads(bucket: string): Promise<string[]> {
  const { Uploads = [] } = await garage.client.send(
    new ListMultipartUploadsCommand({ Bucket: bucket }),
  );
  return Uploads.map((upload) => upload.Key ?? '');
}

describeStorageContract('S3', {
  async make() {
    const settings = await garage.freshBucket();
    return {
      provider: createS3Storage(settings),
      leftovers: () => unfinishedUploads(settings.bucket),
    };
  },
  makeBroken: async () => createS3Storage(await wrongSecretSettings()),
});

describe('S3 storage', () => {
  it('round-trips a file bigger than one 5 MiB part', async () => {
    const storage = createS3Storage(await garage.freshBucket());
    const bytes = randomBytes(12 * 1024 * 1024 + 3);
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    const result = await storage.upload('org-1/doc-1/v-1', Readable.from([bytes]));
    const download = await storage.download('org-1/doc-1/v-1');

    expect(result).toEqual({ sizeBytes: bytes.length, sha256 });
    expect(download.size).toBe(bytes.length);
    expect((await buffer(download.stream)).equals(bytes)).toBe(true);
  });

  it('aborts the multipart upload when the stream fails after several parts', async () => {
    const settings = await garage.freshBucket();
    const storage = createS3Storage(settings);
    let sent = 0;
    const failing = new Readable({
      read() {
        sent += 1;
        if (sent > 12) this.destroy(new Error('connection lost'));
        else this.push(randomBytes(1024 * 1024));
      },
    });

    await expect(storage.upload('org-1/doc-1/v-1', failing)).rejects.toThrow('connection lost');

    await expect(storage.download('org-1/doc-1/v-1')).rejects.toBeInstanceOf(StorageNotFoundError);
    expect(await unfinishedUploads(settings.bucket)).toEqual([]);
  });

  it('rejects an upload the bucket refuses and stops reading the stream', async () => {
    const storage = createS3Storage(await wrongSecretSettings());
    const endless = new Readable({
      read() {
        this.push(randomBytes(1024 * 1024));
      },
    });

    await expect(storage.upload('org-1/doc-1/v-1', endless)).rejects.toMatchObject({
      $metadata: { httpStatusCode: 403 },
    });

    expect(endless.destroyed).toBe(true);
  });

  it('passes a download failure other than a missing key through as a general error', async () => {
    const storage = createS3Storage(await wrongSecretSettings());

    const failure = storage.download('org-1/doc-1/v-1');

    await expect(failure).rejects.toThrow();
    await expect(failure).rejects.not.toBeInstanceOf(StorageNotFoundError);
  });
});

describe('S3 storage prepare()', () => {
  it('creates a missing bucket', async () => {
    const settings = garage.missingBucket();

    await createS3Storage(settings).prepare();

    await expect(
      garage.client.send(new HeadBucketCommand({ Bucket: settings.bucket })),
    ).resolves.toBeDefined();
  });

  it('leaves an existing bucket and its objects alone, with no probe object behind', async () => {
    const settings = await garage.freshBucket();
    const storage = createS3Storage(settings);
    await storage.upload('org-1/doc-1/v-1', Readable.from([Buffer.from('kept')]));

    await storage.prepare();

    expect(await garage.objectNames(settings.bucket)).toEqual(['org-1/doc-1/v-1']);
    const download = await storage.download('org-1/doc-1/v-1');
    expect((await buffer(download.stream)).toString()).toBe('kept');
  });

  it('stops for a wrong secret key, naming the bucket and not the secret', async () => {
    const settings = await wrongSecretSettings();

    const failure = createS3Storage(settings).prepare();

    await expect(failure).rejects.toThrow(settings.bucket);
    await expect(failure).rejects.toThrow(/keys are wrong/);
    await expect(failure).rejects.not.toThrow(settings.secretAccessKey);
  });

  it('stops for a wrong region, saying the region is probably wrong', async () => {
    const settings = { ...(await garage.freshBucket()), region: 'eu-west-9' };

    const failure = createS3Storage(settings).prepare();

    await expect(failure).rejects.toThrow(settings.bucket);
    await expect(failure).rejects.toThrow(/region is probably wrong/);
    await expect(failure).rejects.not.toThrow(settings.secretAccessKey);
  });

  it('stops for a redirect to another region, saying the region is probably wrong', async () => {
    // Amazon S3 answers a bucket in another region with 301; Garage can't, so a stand-in server does.
    const redirecting = createHttpServer((_request, response) => {
      response.writeHead(301, { 'x-amz-bucket-region': 'eu-west-1' }).end();
    });
    await new Promise<void>((resolve) => redirecting.listen(0, '127.0.0.1', resolve));
    const { port } = redirecting.address() as AddressInfo;
    const settings = { ...garage.settings, endpoint: `http://127.0.0.1:${String(port)}` };

    try {
      const failure = createS3Storage(settings).prepare();

      await expect(failure).rejects.toThrow(settings.bucket);
      await expect(failure).rejects.toThrow(/region is probably wrong/);
    } finally {
      redirecting.close();
    }
  });

  it('stops for a missing bucket and a key that may not create buckets', async () => {
    const settings = { ...garage.missingBucket(), ...(await garage.limitedKey()) };

    const failure = createS3Storage(settings).prepare();

    await expect(failure).rejects.toThrow(
      `create bucket ${settings.bucket} or use a key that may create buckets`,
    );
    await expect(failure).rejects.not.toThrow(settings.secretAccessKey);
  });

  it('stops for a key that may only read the bucket', async () => {
    // Only the fixed test bucket has a name the Garage tool can find.
    const key = await garage.limitedKey();
    await garage.allowRead(garage.settings.bucket, key.accessKeyId);
    const settings = { ...garage.settings, ...key };

    const failure = createS3Storage(settings).prepare();

    await expect(failure).rejects.toThrow(settings.bucket);
    await expect(failure).rejects.toThrow(/may only read/);
    await expect(failure).rejects.not.toThrow(settings.secretAccessKey);
  });

  it('retries while nothing answers, then gives up', async () => {
    const settings = {
      ...garage.settings,
      endpoint: `http://127.0.0.1:${String(await freePort())}`,
    };
    const started = Date.now();

    const failure = createS3Storage(settings, { bootTries: 3, bootRetryDelayMs: 200 }).prepare();

    await expect(failure).rejects.toThrow(/can't reach/i);
    await expect(failure).rejects.toThrow(settings.bucket);
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
  });
});

describe('S3 storage isReady()', () => {
  it('is ready while the server runs and not ready, naming the bucket, within about 2 s once it stops', async () => {
    const own = await startTestGarage();
    const storage = createS3Storage(own.settings);
    expect(await storage.isReady()).toEqual({ ready: true });

    await own.stop();
    const started = Date.now();

    expect(await storage.isReady()).toEqual({
      ready: false,
      reason: expect.stringContaining(own.settings.bucket) as string,
    });
    expect(Date.now() - started).toBeLessThan(2_500);
  });
});

/** A local port where nothing listens. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
