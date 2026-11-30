import { randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { FileFacts } from './file-facts.js';
import {
  keyParts,
  reasonOf,
  StorageNotFoundError,
  type StorageProvider,
} from './storage-provider.js';

const connectionTimeoutMs = 5_000;
const partSizeBytes = 5 * 1024 * 1024;
const partsInFlight = 4;
const readyTimeoutMs = 2_000;
/** Where the boot check writes its probe: outside the key rule, so no stored file can be there. */
const probeFolder = '.paperstack-probe';
/** The SDK warns about every streamed PutObject; `Upload` streams small files that way on purpose. */
const unknownLengthWarning = 'Stream of unknown length as the Body of a PutObject request';

/** The SDK's own logger: quiet like its default, but other warnings still reach the console. */
const sdkLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: (message: unknown) => {
    if (!String(message).includes(unknownLengthWarning)) console.warn(message);
  },
  error: () => undefined,
};

export interface S3StorageSettings {
  /** Empty or missing means Amazon S3. */
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `endpoint/bucket/key` addresses, needed by Garage and SeaweedFS. */
  forcePathStyle: boolean;
}

/** How long boot waits for storage that doesn't answer yet. Only tests change these. */
export interface S3BootRetry {
  /** Tries before giving up; 10 by default. */
  bootTries: number;
  /** Wait between tries; 1 s by default. */
  bootRetryDelayMs: number;
}

const defaultBootRetry: S3BootRetry = { bootTries: 10, bootRetryDelayMs: 1_000 };

/**
 * Keeps files in an S3-compatible bucket. The object name is exactly the key, with no prefix
 * (ADR 0009). Downloads stream through the api; there are no presigned links (ADR 0005).
 */
export function createS3Storage(
  settings: S3StorageSettings,
  bootRetry: S3BootRetry = defaultBootRetry,
): StorageProvider {
  const { bucket } = settings;
  const config: S3ClientConfig = {
    ...(settings.endpoint ? { endpoint: settings.endpoint } : {}),
    region: settings.region,
    forcePathStyle: settings.forcePathStyle,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
    // With the defaults, Garage fails downloads of files uploaded in parts ("checksum mismatch"),
    // and PutObject with a stream of unknown length crashes inside the SDK.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: { connectionTimeout: connectionTimeoutMs },
    retryMode: 'standard',
    maxAttempts: 3,
    logger: sdkLogger,
  };
  const client = new S3Client(config);
  // The boot check does its own retries, and readiness must answer quickly: one try per call.
  const singleTry = new S3Client({ ...config, maxAttempts: 1 });

  /** The key itself, once checked: keys that aren't valid are refused before any request. */
  function checkedKey(key: string): string {
    keyParts(key);
    return key;
  }

  return {
    async upload(key, stream) {
      const name = checkedKey(key);
      const facts = new FileFacts();
      const counted = new Transform({
        transform(chunk, _encoding, done) {
          done(null, facts.add(chunk));
        },
      });
      // One PutObject for small files, multipart above one part; at most about 20 MiB in memory.
      const upload = new Upload({
        client,
        params: { Bucket: bucket, Key: name, Body: counted },
        partSize: partSizeBytes,
        queueSize: partsInFlight,
        leavePartsOnError: false,
      });
      // A failing or cancelled source destroys `counted`, which fails the upload; the upload then
      // aborts its multipart upload, so nothing appears under the key.
      let sourceError: unknown;
      stream.once('error', (error) => (sourceError = error));
      const piped = pipeline(stream, counted);
      piped.catch(() => undefined);
      try {
        await upload.done();
        await piped;
      } catch (error) {
        stream.destroy();
        // The source's own failure explains more than the upload failure it caused.
        throw sourceError ?? error;
      }
      return facts.result();
    },

    async download(key, range) {
      const name = checkedKey(key);
      try {
        const object = await client.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: name,
            Range: range && `bytes=${String(range.start)}-${String(range.end)}`,
          }),
        );
        // A ranged answer's length is the part's; its `bytes <start>-<end>/<size>` names the whole.
        const whole = object.ContentRange?.split('/')[1];
        return {
          stream: object.Body as Readable,
          size: whole === undefined ? (object.ContentLength ?? 0) : Number(whole),
        };
      } catch (error) {
        throw isNotFound(error) ? new StorageNotFoundError(key) : error;
      }
    },

    async has(key) {
      const name = checkedKey(key);
      try {
        await client.send(new HeadObjectCommand({ Bucket: bucket, Key: name }));
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },

    async delete(key) {
      const name = checkedKey(key);
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: name }));
    },

    async prepare() {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await checkBucket(singleTry, bucket);
          return;
        } catch (error) {
          if (statusOf(error) !== undefined || error instanceof S3StorageBootError) {
            throw toBootError(error, bucket);
          }
          if (attempt >= bootRetry.bootTries) {
            throw new S3StorageBootError(
              `Can't reach the S3 storage for bucket ${bucket} after ${String(attempt)} tries. Check the endpoint and that the storage server is running.`,
              { cause: error },
            );
          }
          await sleep(bootRetry.bootRetryDelayMs);
        }
      }
    },

    async isReady() {
      try {
        await singleTry.send(new HeadBucketCommand({ Bucket: bucket }), {
          abortSignal: AbortSignal.timeout(readyTimeoutMs),
        });
        return { ready: true };
      } catch (error) {
        const status = statusOf(error);
        const reason =
          status === undefined
            ? `Can't reach the S3 storage for bucket ${bucket}: ${reasonOf(error)}`
            : `The S3 storage answered HTTP ${String(status)} for bucket ${bucket}.`;
        return { ready: false, reason };
      }
    },
  };
}

/** Whether an S3 failure means "no object under that name". */
function isNotFound(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.name === 'NoSuchKey' || error.$metadata.httpStatusCode === 404)
  );
}

/** The HTTP status of an S3 failure, or undefined when no HTTP answer came. */
function statusOf(error: unknown): number | undefined {
  return error instanceof S3ServiceException ? error.$metadata.httpStatusCode : undefined;
}

/** A boot check failure with a plain message for the self-hoster; never retried. */
class S3StorageBootError extends Error {
  override name = 'S3StorageBootError';
}

/**
 * The boot check: the bucket answers (and is created when missing), and a tiny probe object can be
 * written and deleted. Throws an S3StorageBootError for clear problems; failures without an HTTP answer
 * pass through so the caller can retry them.
 */
async function checkBucket(client: S3Client, bucket: string): Promise<void> {
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (error) {
    // HeadBucket has no error body: only the status code tells what went wrong.
    if (statusOf(error) !== 404) throw error;
    // Only for a missing bucket: on AWS us-east-1, CreateBucket resets an existing bucket's ACLs.
    await createBucket(client, bucket);
  }
  const probe = `${probeFolder}/${randomUUID()}`;
  try {
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: probe, Body: '' }));
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: probe }));
  } catch (error) {
    if (statusOf(error) !== 403) throw error;
    throw new S3StorageBootError(
      `Can't write to the S3 bucket ${bucket}: the key may only read it. Use a key that may read and write the bucket.`,
      { cause: error },
    );
  }
}

async function createBucket(client: S3Client, bucket: string): Promise<void> {
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  } catch (error) {
    const name = error instanceof S3ServiceException ? error.name : undefined;
    // Made by someone else using the same key a moment ago: the bucket is there.
    if (name === 'BucketAlreadyOwnedByYou') return;
    if (name === 'BucketAlreadyExists') {
      throw new S3StorageBootError(
        `The S3 bucket name ${bucket} is already taken by someone else. Choose another bucket name.`,
        { cause: error },
      );
    }
    if (statusOf(error) === 403) {
      throw new S3StorageBootError(
        `The S3 bucket ${bucket} doesn't exist and the key may not create it: create bucket ${bucket} or use a key that may create buckets.`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** Turns a failure that came with an HTTP answer into a plain message naming the bucket. */
function toBootError(error: unknown, bucket: string): S3StorageBootError {
  if (error instanceof S3StorageBootError) return error;
  const status = statusOf(error);
  if (status === 403) {
    return new S3StorageBootError(
      `Access to the S3 bucket ${bucket} was refused: the keys are wrong, have no access to it, or the bucket belongs to someone else.`,
      { cause: error },
    );
  }
  // 400 from most services; 301 from Amazon S3 when the bucket lives in another region.
  if (status === 400 || status === 301) {
    return new S3StorageBootError(
      `The S3 storage refused requests for bucket ${bucket}: the region is probably wrong.`,
      { cause: error },
    );
  }
  return new S3StorageBootError(
    `Can't use the S3 bucket ${bucket}: the storage answered with HTTP ${String(status)}.`,
    { cause: error },
  );
}
