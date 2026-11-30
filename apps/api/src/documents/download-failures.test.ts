import { rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { realPdf } from '@paperstack/config/test-files';
import { createLocalStorage, type StorageProvider } from '@paperstack/storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

/** How the fake storage lets a download down. */
type Fault = 'none' | 'unreachable' | 'fails-halfway' | 'stalls-halfway';

/** Real local storage whose downloads can be told to fail, swapped in for the api's own. */
class FlakyStorage implements StorageProvider {
  fault: Fault = 'none';
  /** The last stream a faulty download handed out. */
  served: Readable | undefined;
  private readonly real: StorageProvider;

  constructor(folder: string) {
    this.real = createLocalStorage({ root: folder });
  }

  async download(key: string) {
    if (this.fault === 'unreachable') {
      throw new Error('connect ECONNREFUSED 10.0.0.5:3900 (/srv/storage/secret)');
    }
    const file = await this.real.download(key);
    if (this.fault === 'none') return file;
    const bytes = Buffer.concat(await file.stream.toArray());
    const half = bytes.subarray(0, Math.floor(file.size / 2));
    this.served =
      this.fault === 'fails-halfway'
        ? Readable.from(
            (function* () {
              yield half;
              throw new Error('storage connection reset');
            })(),
          )
        : // Sends half the bytes, then waits forever for the rest.
          new Readable({ read() {} });
    if (this.fault === 'stalls-halfway') this.served.push(half);
    return { stream: this.served, size: file.size };
  }

  upload(...[key, stream]: Parameters<StorageProvider['upload']>) {
    return this.real.upload(key, stream);
  }

  has(key: string) {
    return this.real.has(key);
  }

  delete(key: string) {
    return this.real.delete(key);
  }

  prepare() {
    return this.real.prepare();
  }

  isReady() {
    return this.real.isReady();
  }
}

describe('GET /api/v1/documents/{id}/download when storage fails', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let storage: FlakyStorage;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({
      logger,
      makeStorage: (folder) => (storage = new FlakyStorage(folder)),
    });
  });

  beforeEach(async () => {
    storage.fault = 'none';
    storage.served = undefined;
    logger.entries.length = 0;
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Uploads a file of `sizeBytes` and answers the new document's id. */
  async function uploaded(sizeBytes = 64 * 1024): Promise<string> {
    const upload = await harness.upload([filePart('Report.pdf', realPdf(sizeBytes))]);
    expect(upload.status).toBe(201);
    return String(upload.body.id);
  }

  const downloadUrl = (id: string) => `${harness.url}/api/v1/documents/${id}/download`;

  /** The status and body text of a download as the signed-in owner. */
  async function download(id: string) {
    const response = await fetch(downloadUrl(id), { headers: { cookie: harness.cookie } });
    return { status: response.status, text: await response.text() };
  }

  it('answers a file gone from storage with 500 document_file_missing, logging the id and recording nothing', async () => {
    const id = await uploaded();
    // No stored key makes `rm` fail, so the test can't pass by accident.
    const [key = 'no-stored-key'] = await harness.storedKeys();
    await rm(`${harness.storageFolder}/${key}`);

    const answer = await download(id);

    expect(answer.status).toBe(500);
    expect(JSON.parse(answer.text)).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'document_file_missing',
      detail: "This document's file could not be found on the server.",
    });
    expect(answer.text).not.toContain(harness.storageFolder);
    expect(answer.text).not.toContain(key);
    expect(logger.at('error').join('\n')).toContain(id);
    expect(
      (await recordedEntries(harness.url, harness.cookie)).map(({ activity }) => activity),
    ).toEqual(['document.uploaded']);
  });

  it('answers unreachable storage with 500 internal_error, details only in the log', async () => {
    const id = await uploaded();
    storage.fault = 'unreachable';

    const answer = await download(id);

    expect(answer.status).toBe(500);
    expect(JSON.parse(answer.text)).toMatchObject({ status: 500, code: 'internal_error' });
    expect(answer.text).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|secret/u);
    // The log says what went wrong, with the storage server's address cleaned out like any IP.
    const logged = logger.at('error').join('\n');
    expect(logged).toContain('connect ECONNREFUSED');
    expect(logged).not.toContain('10.0.0.5');
  });

  it('cuts the connection when storage fails halfway, never finishing cleanly', async () => {
    const size = 256 * 1024;
    const id = await uploaded(size);
    storage.fault = 'fails-halfway';

    const response = await fetch(downloadUrl(id), { headers: { cookie: harness.cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe(String(size));
    let received = 0;
    const reading = (async () => {
      for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
        received += chunk.length;
      }
    })();

    await expect(reading).rejects.toThrow();
    expect(received).toBeLessThan(size);
    expect(logger.at('error').join('\n')).toMatch(
      new RegExp(`${id}[^]*storage connection reset`, 'u'),
    );
  });

  it('destroys the storage stream when the client cancels halfway', async () => {
    const id = await uploaded(256 * 1024);
    storage.fault = 'stalls-halfway';
    const cancel = new AbortController();

    const response = await fetch(downloadUrl(id), {
      headers: { cookie: harness.cookie },
      signal: cancel.signal,
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    expect((await reader.read()).value?.length).toBeGreaterThan(0);
    cancel.abort();

    await vi.waitFor(() => {
      expect(storage.served?.destroyed).toBe(true);
    });
  });
});
