import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const sara = {
  user: { id: 'u1', name: 'Sara Khan', email: 'sara@acme.com' },
  membership: { id: 'm1', organizationId: 'o1', role: 'member' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download', 'documents.upload'],
};

function exportOf(id: string, scopeName: string, more: object = {}) {
  return {
    id,
    state: 'ready',
    origin: 'web',
    scope: 'folder',
    scopeName,
    folderId: 'f1',
    versions: 'all',
    documentCount: 3,
    leftOutCount: 0,
    documentsDone: 3,
    bytesWritten: 2048,
    fileName: `PaperStack export - ${scopeName} - 2026-11-04.zip`,
    sizeBytes: 2048,
    problem: null,
    asOf: '2026-11-04T09:12:00.000Z',
    createdAt: '2026-11-04T09:12:00.000Z',
    readyAt: '2026-11-04T09:13:00.000Z',
    keepUntil: '2026-11-11T09:13:00.000Z',
    finishedAt: '2026-11-04T09:13:00.000Z',
    ...more,
  };
}

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

describe('the Exports page at /exports', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answerMe(sara);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  /** Opens `/exports` as the signed-in Sara while the api lists `pages` (each after the last's cursor). */
  async function openWith(...pages: object[][]) {
    pages.forEach((items, at) => {
      const cursor = at === 0 ? '' : `cursor=c${String(at)}&`;
      api.answer(`/api/v1/exports?${cursor}limit=100`, {
        status: 200,
        body: JSON.stringify({
          items,
          nextCursor: at < pages.length - 1 ? `c${String(at + 1)}` : null,
        }),
      });
    });
    const response = await fetch(`${web.url}/exports`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return { response, html, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  it('lists every one of your exports, newest first, following the pages to the end', async () => {
    const { response, html, main } = await openWith(
      [exportOf('e3', 'Invoices 2026'), exportOf('e2', 'Clients', { state: 'cancelled' })],
      [exportOf('e1', 'Receipts', { state: 'expired' })],
    );

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Exports · PaperStack</title>');
    expect(main).toContain('Exports');
    expect(main).toContain(
      'Each export is kept 7 days after it is ready. Only you can download yours.',
    );
    expect([...html.matchAll(/data-export="([^"]+)"/g)].map(([, id]) => id)).toEqual([
      'e3',
      'e2',
      'e1',
    ]);
    expect(html).toContain('href="/api/v1/exports/e3/download"');
  });

  it('asks the api for the exports as the visitor', async () => {
    const asked = api.received.length;
    await openWith([]);
    const list = api.received.slice(asked).find(({ url }) => url.startsWith('/api/v1/exports'));

    expect(list?.method).toBe('GET');
    expect(list?.headers.cookie).toBe(api.cookie);
  });

  it('says where Export lives when there are none', async () => {
    const { main } = await openWith([]);

    expect(main).toContain('No exports yet');
    expect(main).toContain(
      'Export a folder from its ⋯ menu, or select documents and choose Export.',
    );
  });

  it('is not in the sidebar', async () => {
    const { html } = await openWith([]);
    const sidebar = /<aside[^>]*>(.*?)<\/aside>/s.exec(html)?.[1] ?? '';

    expect(sidebar).not.toContain('href="/exports"');
  });

  it('says so when your exports could not be loaded', async () => {
    api.answer('/api/v1/exports?limit=100', {
      status: 500,
      body: JSON.stringify({ code: 'internal' }),
    });
    const response = await fetch(`${web.url}/exports`, {
      headers: { cookie: api.cookie },
    });

    expect(textOf(await response.text(), /<main[^>]*>(.*?)<\/main>/s)).toContain(
      'Your exports could not be loaded',
    );
  });

  it('shows the "no access" screen to someone who may not export, without asking the api', async () => {
    api.answerMe({ ...sara, can: ['documents.view'] });
    const asked = api.received.length;
    const { main } = await openWith([]);
    api.answerMe(sara);

    expect(main).toContain("You don't have access to this page");
    expect(
      api.received.slice(asked).filter(({ url }) => url.startsWith('/api/v1/exports')),
    ).toEqual([]);
  });

  it('sends a signed-out visitor to sign-in, back to /exports after', async () => {
    api.answerMe(undefined);
    const response = await fetch(`${web.url}/exports`, { redirect: 'manual' });
    api.answerMe(sara);

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/sign-in?next=%2Fexports');
  });
});
