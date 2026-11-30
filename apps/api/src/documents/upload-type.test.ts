import { request as httpRequest } from 'node:http';
import {
  compoundFile,
  installerClassId,
  plainZip,
  realPdf,
  realProgram,
} from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordingLogger } from '../testing/recording-logger.js';
import { sample, type SampleExtension } from '../testing/samples.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';

const word = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const program = realProgram(2000);
/** Binary bytes that match no signature. */
const junk = Buffer.from([0x01, 0x00, 0xfe, 0x7f, 0x00, 0x13, 0x37, 0x00, 0xff, 0x80]);
const zip = plainZip();

describe('POST /api/v1/documents typing each file by its first bytes', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ logger });
  });

  beforeEach(async () => {
    logger.entries.length = 0;
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The stored type of the one version, and the `Content-Type` its download is sent with. */
  async function typeKept(id: unknown) {
    const [version] = await harness.sql('select mime_type from document_versions');
    const download = await fetch(`${harness.url}/api/v1/documents/${String(id)}/download`, {
      headers: { cookie: harness.cookie },
    });
    await download.arrayBuffer();
    return { stored: version?.mime_type, sent: download.headers.get('content-type') };
  }

  it.each<[SampleExtension, string]>([
    ['pdf', 'application/pdf'],
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['heic', 'image/heic'],
    ['docx', word],
    ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    // Over 64 KB, with its directory past the first 64 KB: the api reads on to find the Word part.
    ['doc', 'application/msword'],
    ['xls', 'application/vnd.ms-excel'],
    ['odt', 'application/vnd.oasis.opendocument.text'],
  ])('takes a real .%s file as %s, whatever type the browser claimed', async (extension, type) => {
    const response = await harness.upload([
      filePart(`sample.${extension}`, await sample(extension), 'application/x-claimed-by-browser'),
    ]);

    expect(response.status).toBe(201);
    expect(response.body.mimeType).toBe(type);
    expect(await typeKept(response.body.id)).toEqual({ stored: type, sent: type });
  });

  it('takes a real PDF named scan.txt as a PDF, keeping its file name', async () => {
    const response = await harness.upload([filePart('scan.txt', realPdf(5000), 'text/plain')]);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ fileName: 'scan.txt', mimeType: 'application/pdf' });
    expect(await typeKept(response.body.id)).toEqual({
      stored: 'application/pdf',
      sent: 'application/pdf',
    });
  });

  it.each([
    ['notes.txt', 'Shopping list\n- milk\n', 'text/plain'],
    ['export.csv', 'name,amount\nTee,12.50\n', 'text/csv'],
    ['README.MD', '# Café notes\n\nÜber alles ✓\n', 'text/markdown'],
  ])('takes text named %s as %s', async (name, text, type) => {
    const response = await harness.upload([filePart(name, text, 'application/octet-stream')]);

    expect(response.status).toBe(201);
    expect(await typeKept(response.body.id)).toEqual({ stored: type, sent: type });
  });

  it('takes a plain zip named .docx as a Word file', async () => {
    const response = await harness.upload([filePart('report.docx', zip)]);

    expect(response.status).toBe(201);
    expect(await typeKept(response.body.id)).toEqual({ stored: word, sent: word });
  });

  describe('refusing a type that is not allowed with 415, keeping nothing', () => {
    it.each([
      ['a program renamed .pdf', 'invoice.pdf', program, 'application/x-msdownload'],
      ['binary junk named .txt', 'notes.txt', junk, null],
      ['text named .exe', 'setup.exe', 'echo hello\n', null],
      ['junk before %PDF', 'scan.pdf', Buffer.concat([junk, realPdf(1000)]), null],
      ['a plain zip named .zip', 'files.zip', zip, 'application/zip'],
      [
        'an installer renamed .doc',
        'invoice.doc',
        compoundFile({
          streams: ['\u4840\u3b3f\u43f2', 'SummaryInformation'],
          classId: installerClassId,
        }),
        'application/x-msi',
      ],
      [
        'a Compound File holding no Office document, named .doc',
        'notes.doc',
        compoundFile({ streams: ['Contents'] }),
        'application/x-cfb',
      ],
    ])('refuses %s', async (_, name, bytes, detectedType) => {
      const response = await harness.upload([filePart(name, bytes)]);

      expect(response.status).toBe(415);
      expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
      expect(response.body).toEqual({
        type: 'about:blank',
        title: 'Unsupported Media Type',
        status: 415,
        code: 'file_type_not_allowed',
        detail: "This type of file can't be uploaded here.",
        detectedType,
      });
      expect(await harness.sql('select id from documents')).toEqual([]);
      expect(await harness.sql('select id from document_versions')).toEqual([]);
      expect(await harness.storedKeys()).toEqual([]);
      expect(await harness.tempFiles()).toEqual([]);
    });
  });

  it('keeps nothing of an upload the client gives up on while its type is being checked', async () => {
    const { body, contentType } = multipart([filePart('scan.pdf', realPdf(200_000))]);
    const request = httpRequest(`${harness.url}/api/v1/documents`, {
      method: 'POST',
      headers: {
        cookie: harness.cookie,
        'content-type': contentType,
        'content-length': String(body.length),
      },
    });
    request.on('error', () => undefined);
    // Less than the 64 KB the check reads, so the api is still waiting for more.
    request.write(body.subarray(0, 20_000));
    await new Promise((resolve) => setTimeout(resolve, 500));

    request.destroy();

    await vi.waitFor(
      async () => {
        expect(await harness.tempFiles()).toEqual([]);
        expect(await harness.storedKeys()).toEqual([]);
      },
      { timeout: 15_000 },
    );
    expect(await harness.sql('select id from documents')).toEqual([]);
    // A visitor closing the tab is no fault of the api's (it answers upload_cut_off, which nobody reads).
    expect(logger.at('error')).toEqual([]);
  });
});
