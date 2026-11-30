// The S3 pass of `pnpm smoke` (scripts/smoke.ts): the api restarts with its files in a Garage bucket
// from compose.smoke.yaml, set up as a self-hoster would in .env, and one file goes into the bucket,
// comes back whole, as a download and as a preview; given a second version, its first is restored, which adds exactly one object to
// the bucket and downloads whole; deleted for good, the document leaves the bucket.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { realPdf } from '@paperstack/config/test-files';
import {
  compose,
  envSettings,
  inApi,
  objectsInBucket,
  storageFolder,
  waitSeconds,
} from './smoke-compose.ts';
import {
  apiIsReady,
  deleteForGood,
  downloadFile,
  expectEqual,
  sentFile,
  sha256,
  signIn,
  step,
  uploadFile,
} from './smoke-http.ts';
import { addThenRestoreFirst } from './smoke-versions.ts';

/**
 * Restarts the api on S3 (a Garage from compose.smoke.yaml), round-trips one file through the
 * bucket, restores its first version over a second, then deletes it for good and checks it left
 * the bucket.
 */
export async function s3Pass(owner: { email: string; password: string }): Promise<void> {
  console.log('\nS3 pass: the api restarts with its files in a Garage bucket');
  // The fixed keys and bucket the smoke Garage makes on first start.
  const garage = parseEnv(readFileSync(new URL('../garage.env', import.meta.url), 'utf8'));
  const bucket = garage['GARAGE_DEFAULT_BUCKET'] ?? '';
  Object.assign(envSettings, {
    STORAGE_PROVIDER: 's3',
    STORAGE_S3_ENDPOINT: 'http://garage:3900',
    STORAGE_S3_BUCKET: bucket,
    STORAGE_S3_ACCESS_KEY_ID: garage['GARAGE_DEFAULT_ACCESS_KEY'] ?? '',
    STORAGE_S3_SECRET_ACCESS_KEY: garage['GARAGE_DEFAULT_SECRET_KEY'] ?? '',
    STORAGE_S3_FORCE_PATH_STYLE: 'true',
  });
  // Garage first, so the api's boot check finds it; then `up` recreates the api with the S3 settings.
  await compose(
    '--profile',
    's3',
    'up',
    '--no-build',
    '--wait',
    '--wait-timeout',
    String(waitSeconds),
    'garage',
  );
  await compose('up', '--no-build', '--wait', '--wait-timeout', String(waitSeconds));
  await step('GET /api/ready answers 200 with storage ok on S3 through the web port', apiIsReady);

  const cookie = await signIn(owner.email, owner.password);
  const file = { name: 'smoke-s3.pdf', bytes: realPdf(1024 * 1024) };
  let documentId = '';
  // Sent once: trying again would upload a second copy.
  await step(
    'POST /api/v1/documents keeps a file on S3 and answers 201',
    async () => {
      const uploaded = await uploadFile(cookie, file.name, file.bytes);
      expectEqual(uploaded.status, 201, 'POST /api/v1/documents status');
      documentId = uploaded.document.id;
    },
    0,
  );
  await step('GET /api/v1/documents/{id}/download sends the file back whole from S3', async () => {
    const download = await downloadFile(cookie, documentId);
    expectEqual(
      { status: download.status, sha256: download.sha256 },
      { status: 200, sha256: sha256(file.bytes) },
      'download',
    );
  });
  await step(
    "GET /api/v1/documents/{id}/preview sends the same file whole from S3, with the download's headers",
    async () => {
      const download = await sentFile(cookie, documentId, 'download');
      const preview = await sentFile(cookie, documentId, 'preview');
      expectEqual(
        preview,
        { status: 200, sha256: sha256(file.bytes), headers: download.headers },
        'preview',
      );
      const { 'content-disposition': saved, 'content-security-policy': policy } = preview.headers;
      if (!saved?.startsWith('attachment;') || !policy?.includes('sandbox')) {
        throw new Error(
          `the preview is not sent as a sandboxed attachment: ${String(saved)} / ${String(policy)}`,
        );
      }
    },
  );
  await step('the file went to the bucket, not the storage folder', async () => {
    expectEqual(
      await inApi(`find ${storageFolder} -path '*/${documentId}/*'`),
      '',
      'files on disk',
    );
    expectEqual(await objectsInBucket(bucket), 1, 'objects in the bucket');
  });
  await restoreOnS3(cookie, documentId, bucket, file.bytes);
  await deleteForGood(cookie, documentId);
  // Garage counts a bucket's objects a moment after a change, hence the default retries.
  await step('deleting for good removes every version from the bucket', async () => {
    expectEqual(await objectsInBucket(bucket), 0, 'objects in the bucket');
  });
}

/**
 * Adds a second version to the S3 document, then restores version 1 (`first`): the restore adds
 * exactly one object to the bucket, and the document downloads whole.
 */
async function restoreOnS3(
  cookie: string,
  documentId: string,
  bucket: string,
  first: Buffer,
): Promise<void> {
  await addThenRestoreFirst(cookie, documentId, {
    name: 'smoke-s3 v2.pdf',
    where: ' on S3',
    // Garage counts a bucket's objects a moment after a change, hence the default retries.
    meanwhile: () =>
      step('the bucket holds both versions', async () => {
        expectEqual(await objectsInBucket(bucket), 2, 'objects in the bucket');
      }),
  });
  await step('the restore adds exactly one object to the bucket', async () => {
    expectEqual(await objectsInBucket(bucket), 3, 'objects in the bucket');
  });
  await step('the restored file downloads whole from S3', async () => {
    const download = await downloadFile(cookie, documentId);
    expectEqual(
      { status: download.status, sha256: download.sha256 },
      { status: 200, sha256: sha256(first) },
      'download',
    );
  });
}
