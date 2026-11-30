import { describe, expect, it } from 'vitest';

import { PaperStack, PaperStackError } from './index.js';

/** A stand-in for `fetch` that keeps every request it gets and answers each with `answer()`. */
function fakeFetch(answer: () => Response = () => Response.json({})) {
  const sent: Request[] = [];
  const fetch = (request: Request) => {
    sent.push(request);
    return Promise.resolve(answer());
  };
  return { sent, fetch };
}

/** Each request as `<METHOD> <address>`. */
const linesOf = (sent: Request[]) => sent.map(({ method, url }) => `${method} ${url}`);

const token = 'pst_example';

describe('resource methods', () => {
  it('lists documents with the query, sending the token, and resolves to the answer body', async () => {
    const page = { items: [], nextCursor: null };
    const { sent, fetch } = fakeFetch(() => Response.json(page));
    const ps = new PaperStack({ url: 'https://dms.example.com', token, fetch });

    await expect(ps.documents.list({ query: { folder: 'f1', limit: 20 } })).resolves.toEqual(page);

    expect(linesOf(sent)).toEqual([
      'GET https://dms.example.com/api/v1/documents?folder=f1&limit=20',
    ]);
    expect(sent[0]?.headers.get('authorization')).toBe(`Bearer ${token}`);
  });

  it('searches documents through ps.search.documents', async () => {
    const page = { items: [], nextCursor: null };
    const { sent, fetch } = fakeFetch(() => Response.json(page));
    const ps = new PaperStack({ url: 'https://dms.example.com', token, fetch });

    await expect(ps.search.documents({ query: { q: 'invoice' } })).resolves.toEqual(page);

    expect(linesOf(sent)).toEqual(['GET https://dms.example.com/api/v1/search?q=invoice']);
  });

  it('adds a tag to a document with both path values', async () => {
    const document = { id: 'd1', tags: [{ id: 't1', name: 'Paid', color: 'green' }] };
    const { sent, fetch } = fakeFetch(() => Response.json(document));
    const ps = new PaperStack({ url: 'https://dms.example.com', token, fetch });

    await expect(ps.documents.addTag({ path: { id: 'd1', tagId: 't1' } })).resolves.toEqual(
      document,
    );

    expect(linesOf(sent)).toEqual(['PUT https://dms.example.com/api/v1/documents/d1/tags/t1']);
  });

  it('deletes a tag, resolving to nothing', async () => {
    const { sent, fetch } = fakeFetch(() => new Response(null, { status: 204 }));
    const ps = new PaperStack({ url: 'https://dms.example.com', token, fetch });

    await expect(ps.tags.delete({ path: { id: 't1' } })).resolves.toBeUndefined();

    expect(linesOf(sent)).toEqual(['DELETE https://dms.example.com/api/v1/tags/t1']);
  });

  it('sends a body as JSON', async () => {
    const tag = { id: 't1', name: 'Paid', color: 'green' };
    const { sent, fetch } = fakeFetch(() => Response.json(tag));
    const ps = new PaperStack({ url: 'https://dms.example.com', token, fetch });

    await expect(
      ps.tags.update({ path: { id: 't1' }, body: { name: 'Paid', color: 'green' } }),
    ).resolves.toEqual(tag);

    expect(linesOf(sent)).toEqual(['PATCH https://dms.example.com/api/v1/tags/t1']);
    expect(sent[0]?.headers.get('content-type')).toBe('application/json');
    expect(await sent[0]?.json()).toEqual({ name: 'Paid', color: 'green' });
  });

  it('reaches the audit log and me, and takes a signal', async () => {
    const { sent, fetch } = fakeFetch();
    const controller = new AbortController();
    const ps = new PaperStack({ url: 'https://dms.example.com', fetch });

    await ps.auditLog.list({ query: { activity: ['tag.created'] } }, { signal: controller.signal });
    await ps.me.get();
    controller.abort();

    expect(linesOf(sent)).toEqual([
      'GET https://dms.example.com/api/v1/audit-entries?activity=tag.created',
      'GET https://dms.example.com/api/v1/me',
    ]);
    expect(sent[0]?.signal.aborted).toBe(true);
  });

  it('works as a function on its own, away from its client', async () => {
    const { sent, fetch } = fakeFetch();
    const { list } = new PaperStack({ url: 'https://dms.example.com', fetch }).tags;

    await list();

    expect(linesOf(sent)).toEqual(['GET https://dms.example.com/api/v1/tags']);
  });

  it('throws a refusal as a PaperStackError, as ps.request does', async () => {
    const problem = { status: 404, code: 'tag_not_found', detail: 'No such tag' };
    const { fetch } = fakeFetch(() =>
      Response.json(problem, {
        status: 404,
        headers: { 'content-type': 'application/problem+json' },
      }),
    );
    const ps = new PaperStack({ url: 'https://dms.example.com', token, fetch });

    const refusal = await ps.tags.delete({ path: { id: 't1' } }).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(PaperStackError);
    expect(refusal).toMatchObject({ status: 404, code: 'tag_not_found' });
  });

  it('is still a PaperStack', () => {
    expect(new PaperStack({ url: 'https://dms.example.com' })).toBeInstanceOf(PaperStack);
  });
});
