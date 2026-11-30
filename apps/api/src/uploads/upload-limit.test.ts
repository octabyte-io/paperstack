import { request as httpRequest } from 'node:http';
import { realPdf, realProgram } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';

const oneMegabyte = 1024 * 1024;

const fileTooLarge = {
  type: 'about:blank',
  title: 'Payload Too Large',
  status: 413,
  code: 'file_too_large',
  detail: 'The largest file you can upload is 1 MB.',
  maxSizeBytes: oneMegabyte,
};

/** A body in 64 KB pieces, as a client streaming it would send them. */
const chunksOf = (body: Buffer) =>
  Array.from({ length: Math.ceil(body.length / 65_536) }, (_, index) =>
    body.subarray(index * 65_536, (index + 1) * 65_536),
  );

interface RawAnswer {
  status: number | undefined;
  body: unknown;
}

describe('the upload size limit (UPLOAD_MAX_SIZE_MB=1)', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness({ env: { UPLOAD_MAX_SIZE_MB: '1' } });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /**
   * Posts to `POST /api/v1/documents` over a plain HTTP request as the signed-in owner. Without a
   * `body` only the headers are sent, and the answer must come before any body does.
   */
  function rawPost(headers: Record<string, string>, body?: Buffer[]): Promise<RawAnswer> {
    return new Promise((resolve, reject) => {
      const request = httpRequest(`${harness.url}/api/v1/documents`, {
        method: 'POST',
        headers: { cookie: harness.cookie, ...headers },
      });
      request.on('error', reject);
      request.on('response', (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          request.destroy();
          resolve({
            status: response.statusCode,
            body: JSON.parse(Buffer.concat(chunks).toString()) as unknown,
          });
        });
      });
      if (body === undefined) {
        request.flushHeaders();
        return;
      }
      for (const chunk of body) request.write(chunk);
      request.end();
    });
  }

  async function nothingKept(): Promise<void> {
    expect(await harness.sql('select id from documents')).toEqual([]);
    expect(await harness.sql('select id from document_versions')).toEqual([]);
    expect(await harness.storedKeys()).toEqual([]);
    expect(await harness.tempFiles()).toEqual([]);
  }

  it('answers 413 file_too_large to a too-big Content-Length before any body is sent', async () => {
    const answer = await rawPost({
      'content-type': 'multipart/form-data; boundary=paperstack-test-boundary',
      'content-length': String(oneMegabyte + 64 * 1024 + 1),
    });

    expect(answer).toEqual({ status: 413, body: fileTooLarge });
    await nothingKept();
  });

  it('answers 413 file_too_large to a too-big file sent without a length, keeping nothing', async () => {
    const { body, contentType } = multipart([filePart('big.pdf', realPdf(oneMegabyte + 1))]);
    const answer = await rawPost(
      { 'content-type': contentType, 'transfer-encoding': 'chunked' },
      chunksOf(body),
    );

    expect(answer).toEqual({ status: 413, body: fileTooLarge });
    await nothingKept();
  });

  it('answers 415 file_type_not_allowed to a too-big program sent without a length', async () => {
    const program = realProgram(oneMegabyte + 1);
    const { body, contentType } = multipart([filePart('big.pdf', program)]);

    const answer = await rawPost(
      { 'content-type': contentType, 'transfer-encoding': 'chunked' },
      chunksOf(body),
    );

    expect(answer).toMatchObject({
      status: 415,
      body: { code: 'file_type_not_allowed', detectedType: 'application/x-msdownload' },
    });
    await nothingKept();
  });

  it('takes a file of exactly the limit', async () => {
    const response = await harness.upload([filePart('fits.pdf', realPdf(oneMegabyte))]);

    expect(response.status).toBe(201);
    expect(response.body.sizeBytes).toBe(oneMegabyte);
  });

  describe('GET /api/v1/uploads/limits', () => {
    it('tells a signed-in user the largest file and the default allowed types', async () => {
      const response = await fetch(`${harness.url}/api/v1/uploads/limits`, {
        headers: { cookie: harness.cookie },
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        maxSizeBytes: oneMegabyte,
        allowedTypes: [
          { mimeType: 'application/pdf', extensions: ['pdf'] },
          { mimeType: 'image/jpeg', extensions: ['jpg', 'jpeg'] },
          { mimeType: 'image/png', extensions: ['png'] },
          { mimeType: 'image/gif', extensions: ['gif'] },
          { mimeType: 'image/webp', extensions: ['webp'] },
          { mimeType: 'image/tiff', extensions: ['tiff', 'tif'] },
          { mimeType: 'image/heic', extensions: ['heic', 'heif'] },
          { mimeType: 'image/bmp', extensions: ['bmp'] },
          {
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            extensions: ['docx'],
          },
          {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            extensions: ['xlsx'],
          },
          {
            mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            extensions: ['pptx'],
          },
          { mimeType: 'application/msword', extensions: ['doc'] },
          { mimeType: 'application/vnd.ms-excel', extensions: ['xls'] },
          { mimeType: 'application/vnd.ms-powerpoint', extensions: ['ppt'] },
          { mimeType: 'application/vnd.oasis.opendocument.text', extensions: ['odt'] },
          { mimeType: 'application/vnd.oasis.opendocument.spreadsheet', extensions: ['ods'] },
          { mimeType: 'application/vnd.oasis.opendocument.presentation', extensions: ['odp'] },
          { mimeType: 'text/plain', extensions: ['txt'] },
          { mimeType: 'text/csv', extensions: ['csv'] },
          { mimeType: 'text/markdown', extensions: ['md', 'markdown'] },
        ],
      });
    });

    it('answers 401 not_signed_in without a session', async () => {
      const response = await fetch(`${harness.url}/api/v1/uploads/limits`);

      expect(response.status).toBe(401);
      expect(((await response.json()) as { code: string }).code).toBe('not_signed_in');
    });
  });
});
