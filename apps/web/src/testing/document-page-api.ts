import createClient from 'openapi-fetch';
import type { Document } from '@/document-list';
import type { Folder } from '@/folder-tree';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginButton, PluginUI } from '@/plugin-ui';
import type { DocumentAccess, PersonLooking } from '@/signed-in';

// The document page's tests' fake api and what it holds: the lease, its folder and plugins. It
// imports no component, so a test's mock of the api client can load it.

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const ben = { id: 'u3', name: 'Ben Ortiz', deactivated: false };

/** "Lease", a text file at version 3, in Contracts, last edited by Ben Ortiz. */
export const lease: Document = {
  id: 'd1',
  title: 'Lease',
  fileName: 'Lease.txt',
  description: 'The office lease',
  mimeType: 'text/plain',
  sizeBytes: 4096,
  versionNumber: 3,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'manage',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-09-10T12:00:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-12T12:00:00.000Z',
  updatedBy: ben,
  tags: [],
  folder: { id: 'f-contracts', name: 'Contracts' },
  values: [],
};

export const contracts: Folder = {
  id: 'f-contracts',
  name: 'Contracts',
  parentId: null,
  documentCount: 1,
  limited: false,
  level: 'manage',
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-01T10:00:00.000Z',
};

/** A request the fake api was sent: its method and path. */
type Asked = string;

/**
 * The fake api behind the page: the document (read and edited), what the plugins list, how each
 * plugin call answers, the organization's fields, and every request asked. Any other list is empty.
 */
export const pageApi = {
  document: lease as Document | undefined,
  plugins: [] as PluginUI[],
  calls: new Map<string, () => Promise<Response>>(),
  fields: [] as { id: string; name: string; type: string; documentCount: number }[],
  /** Answers a request the page's tests set up themselves, before the rest. */
  extra: undefined as ((request: Request) => Promise<Response> | undefined) | undefined,
  asked: [] as Asked[],
};

/** Sets the fake api back to the lease, no plugins and no fields. */
export function resetPageApi(): void {
  Object.assign(pageApi, {
    document: lease,
    plugins: [],
    calls: new Map(),
    fields: [],
    extra: undefined,
    asked: [],
  });
}

async function answer(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  pageApi.asked.push(`${request.method} ${pathname}`);
  const own = pageApi.extra?.(request);
  if (own) return own;
  if (pathname === '/api/v1/plugin-ui') return Response.json({ plugins: pageApi.plugins });
  if (pathname === '/api/v1/fields') return Response.json({ items: pageApi.fields });
  if (pathname === '/api/v1/documents/d1/preview')
    return new Response('Rent is due on the first.', { headers: { 'content-type': 'text/plain' } });
  const call = /^\/api\/v1\/plugin-calls\/(.+)$/.exec(pathname);
  if (call) {
    const answered = pageApi.calls.get(call[1] ?? '');
    return answered ? answered() : Promise.reject(new TypeError('offline'));
  }
  if (pathname === '/api/v1/documents/d1') {
    if (request.method === 'DELETE') return new Response(null, { status: 204 });
    if (!pageApi.document) return Response.json({ code: 'document_not_found' }, { status: 404 });
    if (request.method === 'PATCH') {
      const edit = (await request.json()) as Partial<Document>;
      pageApi.document = { ...pageApi.document, ...edit };
    }
    return Response.json(pageApi.document);
  }
  return Response.json({ items: [], nextCursor: null });
}

/** The api client the page's components get, answered by {@link pageApi}. */
export const fakePageClient = () =>
  createClient<paths>({
    baseUrl: 'http://web.test',
    fetch: (request: Request) => answer(request),
  });

/** A plugin button. */
export const button = (key: string, label: string): PluginButton => ({
  key,
  label,
  icon: 'stamp',
  call: key,
  kind: 'read',
  confirm: null,
});

/** A plugin named `name`, with what `adds` gives it. */
export const plugin = (name: string, displayName: string, adds: Partial<PluginUI>): PluginUI => ({
  name,
  displayName,
  version: '1.0.0',
  file: `/api/v1/plugins/${name}/ui/3f9a1c.js`,
  css: null,
  frame: null,
  toolbar: [],
  actions: [],
  sections: [],
  tabs: [],
  facts: [],
  listActions: [],
  rowMenu: [],
  ...adds,
});

/** Jane, the Owner, who may do everything. */
export const jane: PersonLooking = {
  id: 'u1',
  name: 'Jane Müller',
  role: 'owner',
  can: ['documents.view', 'documents.download', 'documents.edit', 'documents.delete'],
};

/** What Jane may do with a document, on the page. */
export const janeMay: DocumentAccess = {
  canEdit: true,
  canDownload: true,
  canCreateTags: true,
  canDelete: true,
  canManageAccess: true,
  seesEverything: true,
  me: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', deactivated: false },
  person: jane,
};
