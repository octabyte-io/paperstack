import { describe, expect, it } from 'vitest';

import { PaperStack, PaperStackError, type FileAnswer } from './index.js';

const url = 'https://dms.example.com';
const token = 'pst_example';

/** A stand-in for `fetch` that keeps every request it gets and answers each with `answer()`. */
function fakeFetch(answer: () => Response) {
  const sent: Request[] = [];
  const fetch = (request: Request) => {
    sent.push(request);
    return Promise.resolve(answer());
  };
  return { sent, fetch };
}

/** A file answer as the api sends a download: an attachment with its name and size. */
function download(bytes: string, headers: Record<string, string>) {
  return () => new Response(bytes, { status: 200, headers });
}

const pdf = '%PDF-1.7 invoice';

/** Every file answer the client can get, each with the address it is fetched from. */
const fileCalls = [
  {
    name: 'download a document',
    call: (ps: PaperStack) => ps.documents.download({ path: { id: 'd1' } }),
    address: `${url}/api/v1/documents/d1/download`,
  },
  {
    name: 'preview a document',
    call: (ps: PaperStack) => ps.documents.preview({ path: { id: 'd1' } }),
    address: `${url}/api/v1/documents/d1/preview`,
  },
  {
    name: 'download a version',
    call: (ps: PaperStack) => ps.versions.download({ path: { id: 'd1', number: '2' } }),
    address: `${url}/api/v1/documents/d1/versions/2/download`,
  },
  {
    name: 'preview a version',
    call: (ps: PaperStack) => ps.versions.preview({ path: { id: 'd1', number: '2' } }),
    address: `${url}/api/v1/documents/d1/versions/2/preview`,
  },
  {
    name: 'a version’s thumbnail',
    call: (ps: PaperStack) => ps.versions.getThumbnail({ path: { id: 'd1', number: '2' } }),
    address: `${url}/api/v1/documents/d1/versions/2/thumbnail`,
  },
  {
    name: 'the organization logo',
    call: (ps: PaperStack) => ps.organization.getLogo({ path: { logoId: 'l1' } }),
    address: `${url}/api/v1/organization/logo/l1`,
  },
];

describe('a file answer', () => {
  it.each(fileCalls)(
    '$name: resolves to its stream, file name, size and content type',
    async ({ call, address }) => {
      const { sent, fetch } = fakeFetch(
        download(pdf, {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename="Invoice March.pdf"',
          'content-length': '16',
        }),
      );
      const ps = new PaperStack({ url, token, fetch });

      const answer = await call(ps);

      expect(sent[0]?.url).toBe(address);
      expect(sent[0]?.method).toBe('GET');
      expect(sent[0]?.headers.get('authorization')).toBe(`Bearer ${token}`);
      expect(answer).toMatchObject({
        fileName: 'Invoice March.pdf',
        size: 16,
        contentType: 'application/pdf',
      });
      expect(answer.body).toBeInstanceOf(ReadableStream);
      expect(await new Response(answer.body).text()).toBe(pdf);
    },
  );

  it('through ps.request too', async () => {
    const { fetch } = fakeFetch(
      download(pdf, { 'content-type': 'application/pdf', 'content-length': '16' }),
    );
    const ps = new PaperStack({ url, token, fetch });

    const answer = await ps.request('GET /api/v1/documents/{id}/download', {
      path: { id: 'd1' },
    });

    expect(answer.size).toBe(16);
    expect(await new Response(answer.body).text()).toBe(pdf);
  });

  it('reads a non-ASCII name from filename*, not the ASCII stand-in in filename', async () => {
    const { fetch } = fakeFetch(
      download(pdf, {
        'content-type': 'application/pdf',
        'content-disposition':
          'attachment; filename="Rechnung M?rz 2026.pdf"; filename*=UTF-8\'\'Rechnung%20M%C3%A4rz%202026%20%E2%82%AC.pdf',
      }),
    );
    const ps = new PaperStack({ url, fetch });

    const answer = await ps.documents.download({ path: { id: 'd1' } });

    expect(answer.fileName).toBe('Rechnung März 2026 €.pdf');
  });

  it('reads a filename given as a bare token or with escaped quotes', async () => {
    const names = [
      ['attachment; filename=invoice.pdf', 'invoice.pdf'],
      ['attachment; filename="say \\"hi\\".txt"', 'say "hi".txt'],
      ['ATTACHMENT; FILENAME="Upper.pdf"', 'Upper.pdf'],
    ];
    for (const [disposition = '', fileName] of names) {
      const { fetch } = fakeFetch(download(pdf, { 'content-disposition': disposition }));
      const ps = new PaperStack({ url, fetch });
      const answer = await ps.documents.download({ path: { id: 'd1' } });
      expect(answer.fileName).toBe(fileName);
    }
  });

  it('gives null for a missing file name, size and content type', async () => {
    const { fetch } = fakeFetch(() => {
      const answer = new Response(new Blob(['RIFF']).stream(), { status: 200 });
      answer.headers.delete('content-type');
      return answer;
    });
    const ps = new PaperStack({ url, fetch });

    const answer: FileAnswer = await ps.versions.getThumbnail({
      path: { id: 'd1', number: '1' },
    });

    expect(answer).toMatchObject({ fileName: null, size: null, contentType: null });
    expect(await new Response(answer.body).text()).toBe('RIFF');
  });

  it('gives an empty stream for an empty file', async () => {
    const { fetch } = fakeFetch(() => new Response(null, { status: 200 }));
    const ps = new PaperStack({ url, fetch });

    const answer = await ps.documents.download({ path: { id: 'd1' } });

    expect(answer.body).toBeInstanceOf(ReadableStream);
    expect(await new Response(answer.body).text()).toBe('');
  });

  it('leaves the body unread, so a big file never sits whole in memory', async () => {
    let pulled = 0;
    const big = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 200) controller.close();
        else controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    const { fetch } = fakeFetch(() => new Response(big, { status: 200 }));
    const ps = new PaperStack({ url, fetch });

    const answer = await ps.documents.download({ path: { id: 'd1' } });
    const reader = answer.body.getReader();
    await reader.read();
    await reader.cancel();

    expect(pulled).toBeLessThan(5);
  });

  it('throws PaperStackError for a refused download, as for any call', async () => {
    const { fetch } = fakeFetch(() =>
      Response.json(
        {
          type: 'about:blank',
          title: 'Not found',
          status: 404,
          code: 'document_not_found',
          detail: 'No such document',
        },
        { status: 404, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    const ps = new PaperStack({ url, fetch });

    await expect(ps.documents.download({ path: { id: 'd1' } })).rejects.toThrow(
      expect.objectContaining({
        constructor: PaperStackError,
        status: 404,
        code: 'document_not_found',
      }),
    );
  });

  it('still answers JSON for every other call', async () => {
    const { fetch } = fakeFetch(() => Response.json({ items: [], nextCursor: null }));
    const ps = new PaperStack({ url, fetch });

    await expect(ps.documents.list()).resolves.toEqual({ items: [], nextCursor: null });
  });
});
