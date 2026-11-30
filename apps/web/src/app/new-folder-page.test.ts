import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

/** Jane as a Member: she may upload, edit and make folders. */
const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'member' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  topLevel: 'delete',
  can: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.edit',
    'folders.manage',
  ],
};

/** Jane as a Viewer: she may look at and download documents, nothing more. */
const janeAsViewer = {
  ...jane,
  membership: { ...jane.membership, role: 'viewer' },
  can: ['documents.view', 'documents.download'],
};

const clientsId = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const acmeId = '0190a1b2-c3d4-7e5f-8a9b-000000000002';

const folder = (id: string, name: string, parentId: string | null) => ({
  id,
  parentId,
  name,
  limited: false,
  documentCount: 0,
  createdAt: '2026-10-09T16:21:00.000Z',
  updatedAt: '2026-10-09T16:21:00.000Z',
  level: 'delete',
});

const folders = [folder(clientsId, 'Clients', null), folder(acmeId, 'Acme Corp', clientsId)];

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The names of the buttons in `html` that open a menu (by their label or text). */
const menuButtonsOf = (html: string) =>
  [...html.matchAll(/<button[^>]*aria-haspopup="menu"[^>]*>(.*?)<\/button>/gs)].map(
    ([button, inside]) =>
      /aria-label="([^"]+)"/.exec(button)?.[1] ?? textOf(String(inside), /^(.*)$/s),
  );

describe('making folders from the Documents page', () => {
  let api: FakeApi;
  let web: RunningWeb;

  async function open(path: string) {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return { html, main: /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '' };
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/documents', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
    api.answer('/api/v1/uploads/limits', {
      status: 200,
      body: JSON.stringify({ maxSizeBytes: 100 * 1024 * 1024, allowedTypes: null }),
    });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: folders, nextCursor: null, topDocumentCount: 0 }),
    });
    api.answer('/api/v1/tags', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  beforeEach(() => {
    api.answerMe(jane);
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('offers a Member the New menu in the page header, and as the round + button on phones', async () => {
    const { main } = await open('/');

    expect(menuButtonsOf(main)).toContain('New');
    expect(main).toMatch(
      /<button[^>]*aria-haspopup="menu"[^>]*aria-label="New"|aria-label="New"[^>]*aria-haspopup="menu"/,
    );
  });

  it('gives each folder row a ⋯ menu', async () => {
    const { main } = await open('/');

    expect(menuButtonsOf(main)).toContain('More actions for Clients');
  });

  it("puts a ⋯ menu by the open folder's title", async () => {
    const { main } = await open(`/folders/${acmeId}`);

    expect(menuButtonsOf(main)).toContain('More actions for Acme Corp');
  });

  it('puts a + by the Folders heading and a ⋯ menu on each tree branch', async () => {
    const { html } = await open(`/folders/${acmeId}`);

    expect(html).toMatch(/<button[^>]*aria-label="New folder in Acme Corp"/);
    expect(menuButtonsOf(html)).toEqual(
      expect.arrayContaining(['More actions for Clients', 'More actions for Acme Corp']),
    );
  });

  it('makes the sidebar + make folders at the top when no folder is open', async () => {
    const { html } = await open('/');

    expect(html).toMatch(/<button[^>]*aria-label="New folder at the top"/);
  });

  it('shows a Viewer no + and no New, but a ⋯ menu on each folder for Export…', async () => {
    api.answerMe(janeAsViewer);

    const { html } = await open(`/folders/${clientsId}`);

    expect(html).not.toMatch(/aria-label="New folder/);
    expect(menuButtonsOf(html)).toEqual(
      expect.arrayContaining(['More actions for Clients', 'More actions for Acme Corp']),
    );
  });

  it('shows someone whose role may not download no ⋯ menus, as they may not export', async () => {
    api.answerMe({ ...janeAsViewer, can: ['documents.view'] });

    const { html } = await open(`/folders/${clientsId}`);

    expect(menuButtonsOf(html).filter((name) => name !== 'Account menu')).toEqual([]);
  });
});
