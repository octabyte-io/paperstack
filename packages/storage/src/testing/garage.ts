// A throwaway Garage (S3-compatible server) for tests, started with Testcontainers. Test-only: the package
// build leaves src/testing out, and `@paperstack/storage/testing` points at this source for Vitest.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { CreateBucketCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import type { S3StorageSettings } from '../s3-storage.js';

/** The one pinned Garage image; dev, tests and smoke all use this tag (a test checks compose.dev.yaml). */
export const garageImage = 'dxflrs/garage:v2.4.1';

const s3Port = 3900;
const adminPort = 3903;
const region = 'us-east-1';

const repoFile = (name: string) =>
  readFileSync(new URL(`../../../../${name}`, import.meta.url), 'utf8');

/** The same Garage settings file as the dev and smoke Garage. */
const config = repoFile('garage.toml');

/** The fixed keys and bucket Garage makes on first start, shared with dev and smoke. */
const {
  GARAGE_DEFAULT_ACCESS_KEY: accessKeyId = '',
  GARAGE_DEFAULT_SECRET_KEY: secretAccessKey = '',
  GARAGE_DEFAULT_BUCKET: testBucket = '',
} = parseEnv(repoFile('garage.env'));
const testKeys = { accessKeyId, secretAccessKey };

export interface TestGarage {
  /** Settings for the fixed test bucket, which the fixed test key owns. */
  settings: S3StorageSettings;
  /** Creates a fresh, empty bucket and returns settings that point at it. */
  freshBucket(): Promise<S3StorageSettings>;
  /** Settings that point at a bucket nobody has created yet. */
  missingBucket(): S3StorageSettings;
  /** An S3 client signed with the fixed test key, for looking at the bucket from outside. */
  client: S3Client;
  /** The names of every object in a bucket. */
  objectNames(bucket: string): Promise<string[]>;
  /** Makes a second key, which may not create buckets and sees no bucket yet. */
  limitedKey(): Promise<{ accessKeyId: string; secretAccessKey: string }>;
  /** Lets a key read, but not write, a bucket. Only works on the fixed test bucket: buckets made
   * through S3 are named only for the key that made them, so the Garage tool can't find them. */
  allowRead(bucket: string, accessKeyId: string): Promise<void>;
  /** Stops Garage; stopping it again does nothing. */
  stop(): Promise<void>;
}

/** Starts a single-node Garage with fixed test keys and a fixed test bucket. */
export async function startTestGarage(): Promise<TestGarage> {
  const container: StartedTestContainer = await new GenericContainer(garageImage)
    .withCopyContentToContainer([{ content: config, target: '/etc/garage.toml' }])
    .withEnvironment({
      GARAGE_DEFAULT_ACCESS_KEY: accessKeyId,
      GARAGE_DEFAULT_SECRET_KEY: secretAccessKey,
      GARAGE_DEFAULT_BUCKET: testBucket,
    })
    .withCommand(['/garage', 'server', '--single-node', '--default-bucket'])
    .withExposedPorts(s3Port, adminPort)
    // The default port wait runs a shell, which Garage's image lacks.
    .withWaitStrategy(Wait.forHttp('/health', adminPort))
    .start();

  const settings: S3StorageSettings = {
    endpoint: `http://${container.getHost()}:${String(container.getMappedPort(s3Port))}`,
    region,
    bucket: testBucket,
    ...testKeys,
    forcePathStyle: true,
  };
  /** Runs the Garage command-line tool inside the container and returns what it printed. */
  async function garage(args: string[]): Promise<string> {
    const { exitCode, output } = await container.exec(['/garage', ...args]);
    if (exitCode !== 0) throw new Error(`garage ${args.join(' ')} failed: ${output}`);
    return output;
  }

  const client = new S3Client({
    endpoint: settings.endpoint,
    region,
    forcePathStyle: true,
    credentials: testKeys,
  });

  function missingBucket(): S3StorageSettings {
    return { ...settings, bucket: `test-${randomBytes(8).toString('hex')}` };
  }

  let stopped = false;
  return {
    settings,
    client,
    async freshBucket() {
      const fresh = missingBucket();
      await client.send(new CreateBucketCommand({ Bucket: fresh.bucket }));
      return fresh;
    },
    async objectNames(bucket) {
      const { Contents = [] } = await client.send(new ListObjectsV2Command({ Bucket: bucket }));
      return Contents.map((object) => object.Key ?? '');
    },
    async limitedKey() {
      const output = await garage(['key', 'create', `limited-${randomBytes(4).toString('hex')}`]);
      const field = (label: string) => new RegExp(`${label}:\\s*(\\S+)`).exec(output)?.[1] ?? '';
      return { accessKeyId: field('Key ID'), secretAccessKey: field('Secret key') };
    },
    async allowRead(bucket, accessKeyId) {
      await garage(['bucket', 'allow', '--read', bucket, '--key', accessKeyId]);
    },
    missingBucket,
    async stop() {
      if (stopped) return;
      stopped = true;
      client.destroy();
      await container.stop();
    },
  };
}
