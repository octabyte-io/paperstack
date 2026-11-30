import { describe, expect, it } from 'vitest';

import { PaperStack } from './index.js';

/** A stand-in for `fetch` that answers each request with the next of `pages`, keeping every address. */
function pagedFetch(pages: { items: unknown[]; nextCursor: string | null }[]) {
  const sent: URL[] = [];
  const fetch = (request: Request) => {
    sent.push(new URL(request.url));
    const page = pages[sent.length - 1];
    if (page === undefined) throw new Error(`no page ${String(sent.length)}`);
    return Promise.resolve(Response.json(page));
  };
  return { sent, fetch };
}

/** Each request's query, such as `folder=f1&cursor=c1`. */
const queriesOf = (sent: URL[]) => sent.map((url) => url.searchParams.toString());

const pages = [
  { items: [{ id: 'd1' }, { id: 'd2' }], nextCursor: 'c1' },
  { items: [{ id: 'd3' }], nextCursor: 'c2' },
  { items: [{ id: 'd4' }, { id: 'd5' }], nextCursor: null },
];

const clientOver = (fetch: (request: Request) => Promise<Response>) =>
  new PaperStack({ url: 'https://dms.example.com', token: 'pst_example', fetch });

describe('ps.paginate', () => {
  it('gives every item across pages, in order, following the cursors', async () => {
    const { sent, fetch } = pagedFetch(pages);
    const ps = clientOver(fetch);

    const ids: string[] = [];
    for await (const document of ps.paginate(ps.documents.list, { query: { folder: 'f1' } })) {
      ids.push(document.id);
    }

    expect(ids).toEqual(['d1', 'd2', 'd3', 'd4', 'd5']);
    expect(queriesOf(sent)).toEqual(['folder=f1', 'folder=f1&cursor=c1', 'folder=f1&cursor=c2']);
    expect(sent.every((url) => url.pathname === '/api/v1/documents')).toBe(true);
  });

  it('collects everything with Array.fromAsync', async () => {
    const { fetch } = pagedFetch(pages);
    const ps = clientOver(fetch);

    const documents = await Array.fromAsync(ps.paginate(ps.documents.list));

    expect(documents.map(({ id }) => id)).toEqual(['d1', 'd2', 'd3', 'd4', 'd5']);
  });

  it('passes the page size and a starting cursor through to the first call', async () => {
    const { sent, fetch } = pagedFetch(pages.slice(1));
    const ps = clientOver(fetch);

    await Array.fromAsync(ps.paginate(ps.documents.list, { query: { limit: 2, cursor: 'c0' } }));

    expect(queriesOf(sent)).toEqual(['limit=2&cursor=c0', 'limit=2&cursor=c2']);
  });

  it('sends no cursor on the first call, and one only after a non-null nextCursor', async () => {
    const { sent, fetch } = pagedFetch([
      { items: [], nextCursor: 'c1' },
      { items: [], nextCursor: null },
    ]);
    const ps = clientOver(fetch);

    await expect(Array.fromAsync(ps.paginate(ps.tags.list))).resolves.toEqual([]);

    expect(queriesOf(sent)).toEqual(['', 'cursor=c1']);
  });

  it('stops fetching more pages on break', async () => {
    const { sent, fetch } = pagedFetch(pages);
    const ps = clientOver(fetch);

    for await (const document of ps.paginate(ps.documents.list)) {
      if (document.id === 'd2') break;
    }

    expect(sent).toHaveLength(1);
  });

  it('reads a one-page folders-style list with one call', async () => {
    const folders = [
      { id: 'f1', name: 'Finance', parentId: null },
      { id: 'f2', name: 'Paid', parentId: 'f1' },
    ];
    const { sent, fetch } = pagedFetch([{ items: folders, nextCursor: null }]);
    const ps = clientOver(fetch);

    await expect(Array.fromAsync(ps.paginate(ps.folders.list))).resolves.toEqual(folders);

    expect(sent.map((url) => url.href)).toEqual(['https://dms.example.com/api/v1/folders']);
  });

  it('stops on its signal with the platform abort error, sending the signal on each call', async () => {
    const controller = new AbortController();
    const signals: AbortSignal[] = [];
    const ps = clientOver((request) => {
      signals.push(request.signal);
      return Promise.resolve(Response.json(pages[signals.length - 1]));
    });

    const seen: string[] = [];
    const reading = (async () => {
      for await (const document of ps.paginate(ps.documents.list, {}, controller)) {
        seen.push(document.id);
        if (document.id === 'd2') controller.abort();
      }
    })();

    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toEqual(['d1', 'd2']);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });

  it('makes no call at all when its signal is already aborted', async () => {
    const { sent, fetch } = pagedFetch(pages);
    const ps = clientOver(fetch);

    await expect(
      Array.fromAsync(ps.paginate(ps.documents.list, {}, { signal: AbortSignal.abort() })),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(sent).toHaveLength(0);
  });
});

describe('ps.paginate.pages', () => {
  it("gives each answer's items, page by page", async () => {
    const { sent, fetch } = pagedFetch(pages);
    const ps = clientOver(fetch);

    const batches = await Array.fromAsync(
      ps.paginate.pages(ps.documents.list, { query: { limit: 2 } }),
    );

    expect(batches).toEqual(pages.map(({ items }) => items));
    expect(queriesOf(sent)).toEqual(['limit=2', 'limit=2&cursor=c1', 'limit=2&cursor=c2']);
  });

  it('stops fetching more pages on break', async () => {
    const { sent, fetch } = pagedFetch(pages);
    const ps = clientOver(fetch);

    for await (const batch of ps.paginate.pages(ps.documents.list)) {
      if (batch.length > 0) break;
    }

    expect(sent).toHaveLength(1);
  });

  it('works as a function on its own, away from its client', async () => {
    const { sent, fetch } = pagedFetch([{ items: [{ id: 't1' }], nextCursor: null }]);
    const ps = clientOver(fetch);
    const { paginate } = ps;

    await expect(Array.fromAsync(paginate.pages(ps.tags.list))).resolves.toEqual([[{ id: 't1' }]]);
    expect(sent).toHaveLength(1);
  });
});
