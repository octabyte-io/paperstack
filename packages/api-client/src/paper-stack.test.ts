import { describe, expect, it } from 'vitest';

import { PaperStack } from './index.js';

/** A stand-in for `fetch` that keeps every request it gets and answers each with `answer()`. */
function fakeFetch(answer: () => Response = () => Response.json({})) {
  const sent: Request[] = [];
  const fetch = (request: Request) => {
    sent.push(request);
    return Promise.resolve(answer());
  };
  return { sent, fetch };
}

const token = 'pst_example';

describe('new PaperStack', () => {
  it('refuses an empty token at once', () => {
    expect(() => new PaperStack({ url: 'https://dms.example.com', token: '' })).toThrow(
      'token is empty',
    );
  });

  it('refuses an address that is not a URL at once', () => {
    expect(() => new PaperStack({ url: 'dms.example.com' })).toThrow('not a URL');
  });
});

describe('ps.request', () => {
  it('sends the address with path values and the query, and the token as a Bearer header', async () => {
    const { sent, fetch } = fakeFetch();
    const ps = new PaperStack({ url: 'https://dms.example.com/', token, fetch });

    await ps.request('GET /api/v1/documents/{id}', { path: { id: 'doc 1/a' } });
    await ps.request('GET /api/v1/documents', {
      query: { folder: 'f1', tag: ['t1', 't2'], limit: 20, cursor: undefined },
    });

    expect(sent.map(({ method, url }) => `${method} ${url}`)).toEqual([
      'GET https://dms.example.com/api/v1/documents/doc%201%2Fa',
      'GET https://dms.example.com/api/v1/documents?folder=f1&tag=t1&tag=t2&limit=20',
    ]);
    expect(sent.map((request) => request.headers.get('authorization'))).toEqual([
      `Bearer ${token}`,
      `Bearer ${token}`,
    ]);
  });

  it('keeps a path the install is served under', async () => {
    const { sent, fetch } = fakeFetch();
    await new PaperStack({ url: 'https://example.com/paperstack', fetch }).request(
      'GET /api/v1/me',
    );
    expect(sent[0]?.url).toBe('https://example.com/paperstack/api/v1/me');
  });

  it('sends no Authorization header without a token', async () => {
    const { sent, fetch } = fakeFetch();
    await new PaperStack({ url: 'https://dms.example.com', fetch }).request('GET /api/v1/me');
    expect(sent[0]?.headers.has('authorization')).toBe(false);
  });

  it('sends the body as JSON and resolves to the answer body', async () => {
    const tag = { id: 't1', name: 'Paid', color: 'green' };
    const { sent, fetch } = fakeFetch(() => Response.json(tag, { status: 201 }));
    const ps = new PaperStack({ url: 'https://dms.example.com', token, fetch });

    const made = await ps.request('POST /api/v1/tags', { body: { name: 'Paid' } });

    expect(made).toEqual(tag);
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.headers.get('content-type')).toBe('application/json');
    expect(await sent[0]?.json()).toEqual({ name: 'Paid' });
  });

  it('resolves to nothing for a call with no answer body', async () => {
    const { sent, fetch } = fakeFetch(() => new Response(null, { status: 204 }));
    const ps = new PaperStack({ url: 'https://dms.example.com', token, fetch });

    await expect(
      ps.request('DELETE /api/v1/tags/{id}', { path: { id: 't1' } }),
    ).resolves.toBeUndefined();
    expect(sent[0]?.method).toBe('DELETE');
    expect(sent[0]?.body).toBeNull();
  });

  it('passes the caller’s signal on to fetch', async () => {
    const { sent, fetch } = fakeFetch();
    const controller = new AbortController();
    const ps = new PaperStack({ url: 'https://dms.example.com', fetch });

    await ps.request('GET /api/v1/me', {}, { signal: controller.signal });
    controller.abort();

    expect(sent[0]?.signal.aborted).toBe(true);
  });

  it('sends the token a function gives as each call starts, so a renewed one is swapped in', async () => {
    const { sent, fetch } = fakeFetch();
    let current = 'psp_first';
    const ps = new PaperStack({ url: 'https://dms.example.com', token: () => current, fetch });

    await ps.request('GET /api/v1/documents');
    current = 'psp_renewed';
    await ps.documents.list();

    expect(sent.map((request) => request.headers.get('authorization'))).toEqual([
      'Bearer psp_first',
      'Bearer psp_renewed',
    ]);
  });

  it('refuses a call whose token function gives an empty token, before calling', async () => {
    const { sent, fetch } = fakeFetch();
    const ps = new PaperStack({ url: 'https://dms.example.com', token: () => '', fetch });

    await expect(ps.request('GET /api/v1/documents')).rejects.toThrow('token is empty');
    expect(sent).toEqual([]);
  });

  it('stops every call when the client’s own signal fires', async () => {
    const { sent, fetch } = fakeFetch();
    const controller = new AbortController();
    const ps = new PaperStack({ url: 'https://dms.example.com', fetch, signal: controller.signal });

    await ps.request('GET /api/v1/documents');
    controller.abort();

    expect(sent[0]?.signal.aborted).toBe(true);
    await expect(ps.request('GET /api/v1/documents')).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(sent).toHaveLength(1);
  });

  it('lets a call given its own signal go on after the client’s signal fires', async () => {
    const { sent, fetch } = fakeFetch();
    const client = new AbortController();
    const ps = new PaperStack({ url: 'https://dms.example.com', fetch, signal: client.signal });
    client.abort();

    const own = new AbortController();
    await expect(ps.request('GET /api/v1/documents', {}, { signal: own.signal })).resolves.toEqual(
      {},
    );
    expect(sent[0]?.signal.aborted).toBe(false);
  });

  it('refuses a route that is not public before calling, also from plain JavaScript', async () => {
    const { sent, fetch } = fakeFetch();
    const ps = new PaperStack({ url: 'https://dms.example.com', fetch });
    const untyped = ps.request.bind(ps) as (route: string) => Promise<unknown>;

    await expect(untyped('POST /api/v1/sessions')).rejects.toThrow(
      'POST /api/v1/sessions is not a public route',
    );
    expect(sent).toEqual([]);
  });
});
