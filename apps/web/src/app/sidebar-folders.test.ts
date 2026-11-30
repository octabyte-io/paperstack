import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'member' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download', 'documents.upload', 'documents.edit'],
};

/** Jane as a Viewer: she may look at and download documents, nothing more. */
const janeAsViewer = {
  ...jane,
  membership: { ...jane.membership, role: 'viewer' },
  can: ['documents.view', 'documents.download'],
};

const clientsId = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const acmeId = '0190a1b2-c3d4-7e5f-8a9b-000000000002';
const contractsId = '0190a1b2-c3d4-7e5f-8a9b-000000000003';
const invoices2Id = '0190a1b2-c3d4-7e5f-8a9b-000000000004';
const invoices10Id = '0190a1b2-c3d4-7e5f-8a9b-000000000005';
const year2026Id = '0190a1b2-c3d4-7e5f-8a9b-000000000006';

const longName = 'Signed supplier agreements and their amendments for the whole region';

const folder = (id: string, name: string, parentId: string | null, limited = false) => ({
  id,
  parentId,
  name,
  limited,
  documentCount: 0,
  createdAt: '2026-10-09T16:21:00.000Z',
  updatedAt: '2026-10-09T16:21:00.000Z',
});

// Out of order on purpose: the tree sorts each level A to Z, numbers in number order.
const folders = [
  folder(invoices10Id, 'Invoices 10', null),
  folder(contractsId, longName, acmeId),
  folder(year2026Id, '2026', invoices10Id),
  folder(acmeId, 'Acme Corp', clientsId, true),
  folder(invoices2Id, 'invoices 2', null),
  folder(clientsId, 'Clients', null),
];

/** The sidebar's folder tree. */
const treeOf = (html: string) =>
  /<nav[^>]*aria-label="Folders"[^>]*>(.*?)<\/nav>/s.exec(html)?.[1] ?? '';

/** The ids of the folders the tree shows, top to bottom. */
const shownIn = (tree: string) =>
  [...tree.matchAll(/<a[^>]*href="\/folders\/([\w-]+)"/g)].map(([, id]) => id);

/** The ids of the folders whose branch is open in the tree. */
const openIn = (tree: string) =>
  [...tree.matchAll(/aria-expanded="true"[^>]*data-branch="([\w-]+)"/g)].map(([, id]) => id);

/** The link the tree highlights as the open folder, or ''. */
const highlightedIn = (tree: string) =>
  /<a[^>]*aria-current="page"[^>]*>.*?<\/a>/s.exec(tree)?.[0] ?? '';

describe("the sidebar's folder tree", () => {
  let api: FakeApi;
  let web: RunningWeb;

  async function open(path: string): Promise<string> {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    return response.text();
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

  it('shows the top folders A to Z with every branch closed at the top, nothing highlighted', async () => {
    const tree = treeOf(await open('/'));

    expect(shownIn(tree)).toEqual([clientsId, invoices2Id, invoices10Id]);
    expect(openIn(tree)).toEqual([]);
    expect(highlightedIn(tree)).toBe('');
  });

  it('opens the branches on the path to the open folder and highlights it with an open-folder icon', async () => {
    const tree = treeOf(await open(`/folders/${contractsId}`));

    expect(shownIn(tree)).toEqual([clientsId, acmeId, contractsId, invoices2Id, invoices10Id]);
    expect(openIn(tree)).toEqual([clientsId, acmeId]);
    expect(highlightedIn(tree)).toContain(`href="/folders/${contractsId}"`);
    expect(highlightedIn(tree)).toContain('lucide-folder-open');
  });

  it('opens the open folder itself, showing its subfolders', async () => {
    const tree = treeOf(await open(`/folders/${invoices10Id}`));

    expect(shownIn(tree)).toEqual([clientsId, invoices2Id, invoices10Id, year2026Id]);
    expect(openIn(tree)).toEqual([invoices10Id]);
  });

  it('asks the api for the folders once for the whole page', async () => {
    const before = api.received.length;

    await open(`/folders/${acmeId}`);

    const asked = api.received.slice(before).filter(({ url }) => url === '/api/v1/folders');
    expect(asked).toHaveLength(1);
  });

  it('gives each folder its full name on hover, however long', async () => {
    const tree = treeOf(await open(`/folders/${acmeId}`));

    const link = new RegExp(`<a[^>]*href="/folders/${contractsId}"[^>]*>.*?</a>`, 's').exec(
      tree,
    )?.[0];

    expect(link).toContain(`title="${longName}"`);
  });

  it('marks a limited folder with a people icon labelled "Limited", inside its link', async () => {
    const tree = treeOf(await open(`/folders/${contractsId}`));
    const link = (id: string) =>
      new RegExp(`<a[^>]*href="/folders/${id}"[^>]*>.*?</a>`, 's').exec(tree)?.[0] ?? '';

    expect(link(acmeId)).toMatch(/role="img"[^>]*aria-label="Limited"/);
    expect(link(acmeId)).toContain('lucide-users');
    expect(link(clientsId)).not.toContain('aria-label="Limited"');
    expect(link(contractsId)).not.toContain('aria-label="Limited"');
  });

  it('shows a Viewer the tree too', async () => {
    api.answerMe(janeAsViewer);

    const tree = treeOf(await open('/'));

    expect(shownIn(tree)).toEqual([clientsId, invoices2Id, invoices10Id]);
  });

  it('shows the tree on the other pages of the app frame', async () => {
    const tree = treeOf(await open('/tags'));

    expect(shownIn(tree)).toEqual([clientsId, invoices2Id, invoices10Id]);
  });
});
