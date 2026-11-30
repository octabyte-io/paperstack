import { afterEach, describe, expect, it, vi } from 'vitest';

import { PaperStack } from './index.js';

/** A stand-in for `fetch` that keeps every request it gets and answers each with `answer()`. */
function fakeFetch(answer: () => Response = () => Response.json({ id: 'd1' }, { status: 201 })) {
  const sent: Request[] = [];
  const fetch = (request: Request) => {
    sent.push(request);
    return Promise.resolve(answer());
  };
  return { sent, fetch };
}

const token = 'pst_example';
const url = 'https://dms.example.com';
const invoice = () =>
  new File(['%PDF-1.7 invoice'], 'Invoice March.pdf', { type: 'application/pdf' });

/** The boundary the request's multipart body is split by. */
function boundaryOf(request: Request | undefined): string {
  const type = request?.headers.get('content-type') ?? '';
  const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(type)?.[1];
  if (boundary === undefined) throw new Error(`Not a multipart body: ${type}`);
  return boundary;
}

/** Every upload the client can send, each with the file part and the address it goes to. */
const uploads = [
  {
    name: 'upload a document',
    call: (ps: PaperStack, file: File) =>
      ps.documents.upload({ query: { folder: 'f1' }, body: { file } }),
    address: `${url}/api/v1/documents?folder=f1`,
    fields: '',
  },
  {
    name: 'add a version',
    call: (ps: PaperStack, file: File) =>
      ps.versions.add({ path: { id: 'd1' }, body: { changeNote: 'Signed', file } }),
    address: `${url}/api/v1/documents/d1/versions`,
    fields: 'Content-Disposition: form-data; name="changeNote"\r\n\r\nSigned\r\n',
  },
];

describe('uploads outside browsers', () => {
  it.each(uploads)(
    '$name: sends a streamed multipart body with its size up front, never following a redirect',
    async ({ call, address, fields }) => {
      const { sent, fetch } = fakeFetch();
      const ps = new PaperStack({ url, token, fetch });

      await expect(call(ps, invoice())).resolves.toEqual({ id: 'd1' });

      const request = sent[0];
      const boundary = boundaryOf(request);
      const fieldParts = fields === '' ? '' : `--${boundary}\r\n${fields}`;
      const body =
        fieldParts +
        `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="file"; filename="Invoice March.pdf"\r\n' +
        'Content-Type: application/pdf\r\n\r\n' +
        '%PDF-1.7 invoice\r\n' +
        `--${boundary}--\r\n`;
      expect(request?.method).toBe('POST');
      expect(request?.url).toBe(address);
      expect(request?.headers.get('authorization')).toBe(`Bearer ${token}`);
      expect(request?.body).toBeInstanceOf(ReadableStream);
      expect(request?.redirect).toBe('error');
      // `duplex` is on every `Request` of Node, Bun and Deno, but not yet in TypeScript's own types.
      expect((request as { duplex?: string } | undefined)?.duplex).toBe('half');
      expect(request?.headers.get('content-length')).toBe(String(new Blob([body]).size));
      expect(await request?.text()).toBe(body);
    },
  );

  it('streams under jsdom too, reading whole a file that has no stream()', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (linux) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/30.1.2',
    });
    const file = invoice();
    // jsdom's files have no `stream()`.
    Object.defineProperty(file, 'stream', { value: undefined });
    const { sent, fetch } = fakeFetch();
    const ps = new PaperStack({ url, token, fetch });

    await ps.documents.upload({ body: { file } });
    vi.unstubAllGlobals();

    expect(sent[0]?.body).toBeInstanceOf(ReadableStream);
    expect(await sent[0]?.text()).toContain('\r\n\r\n%PDF-1.7 invoice\r\n');
  });

  it('cancelling the upload aborts the call and closes the file being read', async () => {
    const controller = new AbortController();
    const reads = { started: false, closed: false };
    const file = new File(['%PDF-1.7'], 'Invoice March.pdf');
    // A file that gives one piece, then waits, as a big file read from disk does.
    file.stream = () =>
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        start(stream) {
          reads.started = true;
          stream.enqueue(new TextEncoder().encode('%PDF'));
        },
        cancel() {
          reads.closed = true;
        },
      });
    const fetch = async (request: Request) => {
      const reader = request.body?.getReader();
      await reader?.read(); // the part's header
      await reader?.read(); // the file's first piece
      controller.abort();
      await reader?.read();
      return Response.json({});
    };
    const ps = new PaperStack({ url, token, fetch });

    const upload = ps.documents.upload({ body: { file } }, { signal: controller.signal });

    await expect(upload).rejects.toThrow(expect.objectContaining({ name: 'AbortError' }));
    expect(reads).toEqual({ started: true, closed: true });
  });

  it('sends the file name and any field as UTF-8, escaping quotes and line breaks', async () => {
    const { sent, fetch } = fakeFetch();
    const ps = new PaperStack({ url, token, fetch });
    const file = new File(['é'], 'Facture "mars"\r\n.pdf');

    await ps.versions.add({ path: { id: 'd1' }, body: { changeNote: 'Signé', file } });

    const request = sent[0];
    const boundary = boundaryOf(request);
    const body =
      `--${boundary}\r\n` +
      'Content-Disposition: form-data; name="changeNote"\r\n\r\nSigné\r\n' +
      `--${boundary}\r\n` +
      'Content-Disposition: form-data; name="file"; filename="Facture %22mars%22%0D%0A.pdf"\r\n' +
      'Content-Type: application/octet-stream\r\n\r\n' +
      'é\r\n' +
      `--${boundary}--\r\n`;
    expect(await request?.text()).toBe(body);
    expect(request?.headers.get('content-length')).toBe(String(new Blob([body]).size));
  });
});

describe('uploads in browsers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(uploads)(
    '$name: sends FormData with the fields and the file',
    async ({ call, address }) => {
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
      });
      const { sent, fetch } = fakeFetch();
      const ps = new PaperStack({ url, token, fetch });

      await expect(call(ps, invoice())).resolves.toEqual({ id: 'd1' });

      const request = sent[0];
      expect(request?.url).toBe(address);
      expect(request?.redirect).toBe('follow');
      const form = await request?.formData();
      const file = form?.get('file');
      expect(file).toBeInstanceOf(File);
      expect((file as File).name).toBe('Invoice March.pdf');
      expect(await (file as File).text()).toBe('%PDF-1.7 invoice');
      expect([...(form?.keys() ?? [])]).toEqual(
        address.endsWith('/versions') ? ['changeNote', 'file'] : ['file'],
      );
    },
  );
});
