import { realPdf, realProgram } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sample } from '../testing/samples.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

const program = realProgram(2000);
/** Binary bytes that match no signature. */
const junk = Buffer.from([0x01, 0x00, 0xfe, 0x7f, 0x00, 0x13, 0x37, 0x00, 0xff, 0x80]);
/** A drawing that opens with an XML declaration, as most drawing apps save one. */
const drawing =
  '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>\n';

/** The api with `UPLOAD_ALLOWED_TYPES` set to `allowed`, for the tests in `body`. */
function withAllowedTypes(
  allowed: string,
  body: (harness: () => Awaited<ReturnType<typeof startUploadHarness>>) => void,
) {
  describe(`POST /api/v1/documents with UPLOAD_ALLOWED_TYPES=${allowed}`, () => {
    let harness: Awaited<ReturnType<typeof startUploadHarness>>;

    beforeAll(async () => {
      harness = await startUploadHarness({ env: { UPLOAD_ALLOWED_TYPES: allowed } });
    });

    beforeEach(async () => {
      await harness.reset();
    });

    afterAll(async () => {
      await harness.stop();
    });

    body(() => harness);
  });
}

/** What `GET /api/v1/uploads/limits` answers the signed-in owner. */
async function limitsOf(harness: Awaited<ReturnType<typeof startUploadHarness>>) {
  const response = await fetch(`${harness.url}/api/v1/uploads/limits`, {
    headers: { cookie: harness.cookie },
  });
  expect(response.status).toBe(200);
  return response.json();
}

withAllowedTypes('pdf', (harness) => {
  it('tells clients only PDF is allowed', async () => {
    expect(await limitsOf(harness())).toEqual({
      maxSizeBytes: 104_857_600,
      allowedTypes: [{ mimeType: 'application/pdf', extensions: ['pdf'] }],
    });
  });

  it('takes a PDF', async () => {
    const response = await harness().upload([filePart('scan.pdf', realPdf(5000))]);

    expect(response.status).toBe(201);
    expect(response.body.mimeType).toBe('application/pdf');
  });

  it('refuses a PNG, which the default list allows, with 415, keeping nothing', async () => {
    const response = await harness().upload([filePart('photo.png', await sample('png'))]);

    expect(response.status).toBe(415);
    expect(response.body).toMatchObject({
      code: 'file_type_not_allowed',
      detectedType: 'image/png',
    });
    expect(await harness().sql('select id from documents')).toEqual([]);
    expect(await harness().storedKeys()).toEqual([]);
  });

  it('refuses text named .txt, which the default list allows', async () => {
    const response = await harness().upload([filePart('notes.txt', 'Shopping list\n')]);

    expect(response.status).toBe(415);
    expect(response.body).toMatchObject({ code: 'file_type_not_allowed', detectedType: null });
  });
});

withAllowedTypes('*', (harness) => {
  it('tells clients any file is allowed', async () => {
    expect(await limitsOf(harness())).toEqual({ maxSizeBytes: 104_857_600, allowedTypes: null });
  });

  it.each([
    ['a program', 'setup.exe', program, 'application/x-msdownload'],
    ['a program renamed .pdf', 'invoice.pdf', program, 'application/x-msdownload'],
    ['binary junk named .txt', 'notes.txt', junk, 'application/octet-stream'],
    ['text named .exe', 'setup.exe', 'echo hello\n', 'application/octet-stream'],
    ['text named .txt', 'notes.txt', 'Shopping list\n', 'text/plain'],
    ['a real PDF', 'scan.pdf', realPdf(5000), 'application/pdf'],
  ])('takes %s as its detected type', async (_, name, bytes, type) => {
    const response = await harness().upload([filePart(name, bytes, 'application/pdf')]);

    expect(response.status).toBe(201);
    expect(response.body.mimeType).toBe(type);
    const [version] = await harness().sql('select mime_type from document_versions');
    expect(version?.mime_type).toBe(type);
  });

  it('still refuses an empty file', async () => {
    const response = await harness().upload([filePart('empty.txt', '')]);

    expect(response.status).toBe(400);
    expect(response.body.errors).toEqual([{ field: 'file', message: 'Must not be empty.' }]);
  });
});

withAllowedTypes('svg', (harness) => {
  it('takes a drawing that opens with an XML declaration as SVG', async () => {
    const response = await harness().upload([filePart('logo.svg', drawing)]);

    expect(response.status).toBe(201);
    expect(response.body.mimeType).toBe('image/svg+xml');
  });

  it('refuses the same XML named .xml, which is no known type', async () => {
    const response = await harness().upload([filePart('logo.xml', drawing)]);

    expect(response.status).toBe(415);
    expect(response.body).toMatchObject({ detectedType: 'application/xml' });
  });
});
