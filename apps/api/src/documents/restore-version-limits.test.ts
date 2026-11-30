import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sample } from '../testing/samples.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

let harness: Awaited<ReturnType<typeof startUploadHarness>>;

beforeAll(async () => {
  harness = await startUploadHarness({
    env: { UPLOAD_MAX_SIZE_MB: '1', UPLOAD_ALLOWED_TYPES: 'png' },
  });
});

afterAll(async () => {
  await harness.stop();
});

it('restores a version accepted before the size limit was lowered and its type disallowed', async () => {
  const png = await sample('png');
  const upload = await harness.upload([filePart('Scan.png', png, 'image/png')]);
  const id = String(upload.body.id);
  await harness.addVersion(id, [filePart('Scan 2.png', Buffer.concat([png, png]), 'image/png')]);
  // v1 as an older install kept it: a 2 MB PDF, over today's limit and of a type no longer allowed.
  const big = realPdf(2 * 1024 * 1024);
  const [v1] = await harness.sql(
    'select storage_key from document_versions where version_number = 1',
  );
  await writeFile(join(harness.storageFolder, String(v1?.storage_key)), big);
  await harness.sql(
    `update document_versions set file_name = 'big.pdf', mime_type = 'application/pdf',
       size_bytes = $1, sha256 = $2 where version_number = 1`,
    [big.length, sha256(big)],
  );

  const response = await harness.restoreVersion(id, 1);

  expect(response.status).toBe(201);
  expect(response.body).toMatchObject({
    fileName: 'Scan.pdf',
    mimeType: 'application/pdf',
    sizeBytes: big.length,
    versionNumber: 3,
  });
  const download = await fetch(`${harness.url}/api/v1/documents/${id}/download`, {
    headers: { cookie: harness.cookie },
  });
  expect(Buffer.from(await download.arrayBuffer()).equals(big)).toBe(true);
});
