import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  topLevel: 'manage',
  can: ['documents.view', 'documents.download', 'documents.upload', 'documents.edit'],
};

/** Jane as a Viewer: she may look at documents, not download or change them. */
const janeAsViewer = {
  ...jane,
  membership: { ...jane.membership, role: 'viewer' },
  can: ['documents.view'],
};

const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

const contractsId = '0b7c3b2e-6a51-4c43-9a0f-3d2b1c4e5f60';
const leasesId = '1c8d4c3f-7b62-4d54-8b1a-4e3c2d5f6a71';
const leaseId = '2d9e5d40-8c73-4e65-9c2b-5f4d3e6a7b82';
const trashedId = '3eaf6e51-9d84-4f76-8d3c-6a5e4f7b8c93';

const folder = (id: string, name: string, parentId: string | null, limited = false) => ({
  id,
  name,
  parentId,
  documentCount: 1,
  limited,
  level: 'manage',
  createdAt: '2026-09-01T10:00:00.000Z',
  createdBy: lina,
});

/** "Lease 2026", version 3 of a 1.2 MB PDF, limited, in Contracts › Leases. */
const lease = {
  id: leaseId,
  title: 'Lease 2026',
  fileName: 'lease.pdf',
  description: 'The new office lease',
  mimeType: 'application/pdf',
  sizeBytes: 1_258_291,
  versionNumber: 3,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'manage',
  limited: true,
  pluginsCanSee: false,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: lina,
  updatedAt: '2026-10-12T09:00:00.000Z',
  updatedBy: lina,
  tags: [],
  folder: { id: leasesId, name: 'Leases' },
  values: [],
};

/** The visible text of some HTML: tags stripped, spaces collapsed. */
const textOf = (html: string) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The first element matching `pattern`'s inside, or ''. */
const partOf = (html: string, pattern: RegExp) => pattern.exec(html)?.[1] ?? '';

describe('the document page at /documents/<id>', () => {
  let api: FakeApi;
  let web: RunningWeb;

  async function open(path: string, cookie: string | undefined = api.cookie) {
    const response = await fetch(`${web.url}${path}`, {
      headers: cookie ? { cookie } : {},
      redirect: 'manual',
    });
    const html = await response.text();
    return { response, html, main: partOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answerMe(jane);
    api.answer('/api/v1/uploads/limits', {
      status: 200,
      body: JSON.stringify({ maxSizeBytes: 100 * 1024 * 1024, allowedTypes: null }),
    });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({
        items: [folder(contractsId, 'Contracts', null), folder(leasesId, 'Leases', contractsId)],
        nextCursor: null,
        topDocumentCount: 0,
      }),
    });
    api.answer(`/api/v1/documents/${leaseId}`, { status: 200, body: JSON.stringify(lease) });
    api.answer(`/api/v1/documents/${trashedId}`, {
      status: 404,
      body: JSON.stringify({ code: 'document_not_found' }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('opens in the app frame with Documents current, titled by the document', async () => {
    api.answerMe(jane);

    const { response, html } = await open(`/documents/${leaseId}`);

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Lease 2026 · PaperStack</title>');
    expect(textOf(partOf(html, /<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/s))).toBe('Documents');
  });

  it('heads the page with the folder trail, the title, its vN pill and the Limited tag', async () => {
    api.answerMe(jane);

    const { main } = await open(`/documents/${leaseId}`);

    expect(textOf(partOf(main, /<nav aria-label="Folder trail"[^>]*>(.*?)<\/nav>/s))).toContain(
      'Documents › Contracts › Leases',
    );
    expect(textOf(partOf(main, /<h1[^>]*>(.*?)<\/h1>/s))).toBe('Lease 2026');
    expect(textOf(main)).toMatch(/Lease 2026 v3 Limited/);
  });

  it('offers Copy link, Upload new version and Download with the size to someone who may', async () => {
    api.answerMe(jane);

    const { main } = await open(`/documents/${leaseId}`);

    expect(main).toContain('Copy link');
    expect(main).toContain('Upload new version');
    expect(textOf(main)).toContain('Download · 1.2 MB');
  });

  it('offers neither Upload new version nor Download to a Viewer', async () => {
    api.answerMe(janeAsViewer);

    const { main } = await open(`/documents/${leaseId}`, api.cookie);

    expect(main).toContain('Copy link');
    expect(main).not.toContain('Upload new version');
    expect(textOf(main)).not.toContain('Download · 1.2 MB');
  });

  it('shows the Details, Access and Versions tabs', async () => {
    api.answerMe(jane);

    const { main } = await open(`/documents/${leaseId}`);
    const tabs = [...main.matchAll(/<button[^>]*role="tab"[^>]*>(.*?)<\/button>/gs)].map(
      ([, label]) => textOf(label ?? ''),
    );

    expect(tabs).toEqual(['Details', 'Access', 'Versions']);
  });

  it('adds the Activity tab after Versions for someone who may view the audit log', async () => {
    api.answerMe({ ...jane, can: [...jane.can, 'audit.view'] });

    const { main } = await open(`/documents/${leaseId}`, api.cookie);
    const tabs = [...main.matchAll(/<button[^>]*role="tab"[^>]*>(.*?)<\/button>/gs)].map(
      ([, label]) => textOf(label ?? ''),
    );

    expect(tabs).toEqual(['Details', 'Access', 'Versions', 'Activity']);
  });

  it('shows the not-found state for a document the api has none of for the person', async () => {
    api.answerMe(jane);

    const { response, html, main } = await open(`/documents/${trashedId}`);

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Document not found · PaperStack</title>');
    expect(textOf(main)).toContain("This document isn't available. It may have been deleted.");
  });

  it('shows the not-found state for an address that cannot name a document', async () => {
    api.answerMe(jane);

    const { main } = await open('/documents/not-a-document');

    expect(textOf(main)).toContain("This document isn't available. It may have been deleted.");
  });

  it('sends a signed-out visitor to sign in, coming back to the page after', async () => {
    api.answerMe(undefined);

    const { response } = await open(`/documents/${leaseId}`, '');

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `/sign-in?next=${encodeURIComponent(`/documents/${leaseId}`)}`,
    );
  });
});
