import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: false },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  topLevel: 'delete',
  can: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.edit',
    'folders.manage',
    'folders.manageAccess',
  ],
};

/** Jane as a Member: she may change who has access, where she holds Manage access. */
const janeAsMember = {
  ...jane,
  membership: { ...jane.membership, role: 'member' },
};

/** Jane as a Viewer: she may look at and download documents, nothing more. */
const janeAsViewer = {
  ...jane,
  membership: { ...jane.membership, role: 'viewer' },
  can: ['documents.view', 'documents.download'],
};

const limits = { maxSizeBytes: 100 * 1024 * 1024, allowedTypes: null };

const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

const clientsId = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const acmeId = '0190a1b2-c3d4-7e5f-8a9b-000000000002';
const contractsId = '0190a1b2-c3d4-7e5f-8a9b-000000000003';
const invoices2Id = '0190a1b2-c3d4-7e5f-8a9b-000000000004';
const invoices10Id = '0190a1b2-c3d4-7e5f-8a9b-000000000005';
const unknownId = '0190a1b2-c3d4-7e5f-8a9b-000000000099';

const folder = (
  id: string,
  name: string,
  parentId: string | null,
  documentCount = 0,
  limited = false,
  level = 'manage',
) => ({
  id,
  parentId,
  name,
  limited,
  documentCount,
  level,
  createdAt: '2026-10-09T16:21:00.000Z',
  updatedAt: '2026-10-09T16:21:00.000Z',
});

// Out of order on purpose: the page sorts them A to Z, numbers in number order.
const folders = [
  folder(invoices10Id, 'Invoices 10', null),
  folder(contractsId, 'Contracts', acmeId, 3),
  folder(acmeId, 'Acme Corp', clientsId, 7, true),
  folder(invoices2Id, 'invoices 2', null, 1),
  folder(clientsId, 'Clients', null),
];

const document = (id: string, title: string, inFolder: { id: string; name: string } | null) => ({
  id,
  title,
  fileName: `${title}.pdf`,
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  level: 'delete',
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: lina,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: lina,
  tags: [],
  folder: inFolder,
});

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The ids of the folder rows, then the document rows, in the order the table shows them. */
const rowsOf = (html: string) =>
  [...html.matchAll(/role="row"[^>]*data-(folder|document)="([\w-]+)"/g)].map(
    ([, kind, id]) => `${String(kind)}:${String(id)}`,
  );

describe('folders on the Documents page', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person while the api lists `items` as the documents. */
  async function open(path: string, items: object[] = []) {
    api.answer('/api/v1/documents', {
      status: 200,
      body: JSON.stringify({ items, nextCursor: null }),
    });
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return { response, html, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  /** The documents list the page asked the api for last. */
  const listAsked = () =>
    api.received.filter(({ url }) => url.startsWith('/api/v1/documents?')).at(-1)?.url;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/uploads/limits', { status: 200, body: JSON.stringify(limits) });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: folders, nextCursor: null, topDocumentCount: 120 }),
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

  describe('at the top, /', () => {
    it('lists only the documents in no folder, after the top folders A to Z, counting them all', async () => {
      const { html, main } = await open('/', [document('d1', 'Lease', null)]);

      expect(listAsked()).toBe('/api/v1/documents?folder=top');
      expect(rowsOf(html)).toEqual([
        `folder:${clientsId}`,
        `folder:${invoices2Id}`,
        `folder:${invoices10Id}`,
        'document:d1',
      ]);
      expect(main).toContain('3 folders · 120 documents · uploads land in Documents');
    });

    it('shows each folder row with a folder icon, "Folder" as its type and how many documents it holds, linking to its address', async () => {
      const { html } = await open('/');
      const row = textOf(
        html,
        new RegExp(`data-folder="${invoices2Id}"[^>]*>(.*?)<div role="row"`, 's'),
      );

      expect(row).toBe('invoices 2 Folder · 1 document Folder 1 document');
      expect(html).toMatch(new RegExp(`<a[^>]*href="/folders/${invoices2Id}"`));
      expect(html).toContain('lucide-folder');
    });

    it('has no trail above the title', async () => {
      const { html } = await open('/');

      expect(html).not.toContain('aria-label="Folder trail"');
    });
  });

  describe('in a folder, /folders/<id>', () => {
    it('lists the documents directly in it, after its subfolders, under its own title, counting them all', async () => {
      const inAcme = { id: acmeId, name: 'Acme Corp' };
      const { response, html, main } = await open(`/folders/${acmeId}`, [
        document('d2', 'Contract', inAcme),
      ]);

      expect(response.status).toBe(200);
      expect(listAsked()).toBe(`/api/v1/documents?folder=${acmeId}`);
      expect(rowsOf(html)).toEqual([`folder:${contractsId}`, 'document:d2']);
      expect(textOf(html, /<h1[^>]*>(.*?)<\/h1>/s)).toBe('Acme Corp');
      expect(main).toContain('1 folder · 7 documents');
      expect(html).toContain('<title>Acme Corp · PaperStack</title>');
    });

    it('shows the clickable trail above the title, and a back link to the parent on phones', async () => {
      const { html } = await open(`/folders/${contractsId}`);
      const trail = textOf(html, /<nav[^>]*aria-label="Folder trail"[^>]*>(.*?)<\/nav>/s);

      expect(trail).toBe('Documents › Clients › Acme Corp ‹ Acme Corp');
      expect(html).toMatch(/aria-label="Folder trail"[^>]*>.*?<a[^>]*href="\/"/s);
      expect(html).toMatch(new RegExp(`<a[^>]*href="/folders/${clientsId}"[^>]*>.*?Clients`, 's'));
      expect(html).toMatch(
        new RegExp(
          `<a[^>]*aria-label="Back to Acme Corp"[^>]*href="/folders/${acmeId}"|<a[^>]*href="/folders/${acmeId}"[^>]*aria-label="Back to Acme Corp"`,
        ),
      );
    });

    it('tags a limited folder\'s title "Limited", and no other folder\'s', async () => {
      const limited = await open(`/folders/${acmeId}`);
      const open_ = await open(`/folders/${contractsId}`);

      expect(textOf(limited.html, /<h1[^>]*>(.*?)<\/h1>/s)).toBe('Acme Corp');
      expect(limited.html).toMatch(/<\/h1><span[^>]*>Limited<\/span>/);
      expect(open_.html).not.toMatch(/<\/h1><span[^>]*>Limited<\/span>/);
    });

    it('offers "Who has access" by the title of every folder they manage, as just the people icon on phones', async () => {
      const inFolder = await open(`/folders/${contractsId}`);
      const atTop = await open('/');

      const button =
        /<h1[^>]*>.*?<\/h1>.*?(<button[^>]*aria-label="Who has access"[^>]*>.*?<\/button>)/s.exec(
          inFolder.html,
        )?.[1] ?? '';
      expect(button).toContain('lucide-users');
      expect(button).toMatch(
        /<span aria-hidden="true" class="max-md:hidden">Who has access<\/span>/,
      );
      expect(atTop.html).not.toContain('aria-label="Who has access"');
    });

    it('marks a limited folder in the trail with a people icon labelled "Limited", on phones too', async () => {
      const { html } = await open(`/folders/${contractsId}`);
      const trail = /<nav[^>]*aria-label="Folder trail"[^>]*>(.*?)<\/nav>/s.exec(html)?.[1] ?? '';

      const marks = [...trail.matchAll(/<span[^>]*role="img"[^>]*aria-label="Limited"[^>]*>/g)];
      expect(marks).toHaveLength(2);
      expect(marks[0]?.[0]).toContain('title="Limited');
      expect(trail).toContain('lucide-users');
      expect(textOf(html, /aria-label="Folder trail"[^>]*>(.*?)<\/nav>/s)).toBe(
        'Documents › Clients › Acme Corp ‹ Acme Corp',
      );
    });

    it('marks a limited folder in the folder list with a people icon labelled "Limited"', async () => {
      const { html } = await open(`/folders/${clientsId}`);
      const row =
        new RegExp(`data-folder="${acmeId}"[^>]*>(.*?)(?:<div role="row"|</main>)`, 's').exec(
          html,
        )?.[1] ?? '';

      expect(row).toMatch(/role="img"[^>]*aria-label="Limited"/);
      expect(html).not.toMatch(
        new RegExp(`data-folder="${invoices2Id}"(?:(?!role="row").)*aria-label="Limited"`, 's'),
      );
    });

    describe('the access strip', () => {
      const person = (id: string, name: string, deactivated = false) => ({
        user: { id, name, deactivated },
        level: 'delete',
      });
      const five = ['Sara Hill', 'Tom Lee', 'Nadia Rahman', 'Omar Ali', 'Ben Ross'].map(
        (name, at) => person(`p${String(at)}`, name),
      );

      /** Makes the api answer who has access to Acme Corp with `people`. */
      const acmeNames = (people: object[]) => {
        api.answer(`/api/v1/folders/${acmeId}/access`, {
          status: 200,
          body: JSON.stringify({
            limited: true,
            people,
            inner: [],
            canBeNamed: [],
            defaultLevel: 'delete',
            fromAbove: [],
          }),
        });
      };

      /** The strip's html, or '' when the page has none. */
      const stripOf = (html: string) =>
        /(<div[^>]*data-access-strip[^>]*>.*?<\/button>)/s.exec(html)?.[1] ?? '';

      it('says how many people can see a limited folder, plus the Owner and Admins, with their faces and Change', async () => {
        acmeNames(five);

        const strip = stripOf((await open(`/folders/${acmeId}`)).html);

        expect(strip).toContain('Only 5 people can see Acme Corp, plus the Owner and Admins');
        expect(strip).toContain('title="Sara Hill"');
        expect(strip).toContain('title="Ben Ross"');
        expect(textOf(strip, /(<button.*<\/button>)/s)).toBe('Change');
      });

      it.each([
        ['a Viewer', janeAsViewer, 'download'],
        ['a Member below Manage access there', janeAsMember, 'delete'],
      ])('is not shown, with no "Who has access" and no asking, to %s', async (_, me, level) => {
        api.answerMe(me);
        acmeNames(five);
        const answerFolders = (items: object[]) => {
          api.answer('/api/v1/folders', {
            status: 200,
            body: JSON.stringify({ items, nextCursor: null, topDocumentCount: 120 }),
          });
        };
        answerFolders(folders.map((one) => ({ ...one, level })));
        const before = api.received.length;
        try {
          const { html } = await open(`/folders/${acmeId}`);

          expect(html).not.toContain('data-access-strip');
          expect(html).not.toContain('aria-label="Who has access"');
          expect(html).toMatch(/<\/h1><span[^>]*>Limited<\/span>/);
          const asked = api.received.slice(before).filter(({ url }) => url.includes('/access'));
          expect(asked).toEqual([]);
        } finally {
          answerFolders(folders);
        }
      });

      it('is shown to a Member with Manage access there', async () => {
        api.answerMe(janeAsMember);
        acmeNames(five);

        const strip = stripOf((await open(`/folders/${acmeId}`)).html);

        expect(textOf(strip, /(<button.*<\/button>)/s)).toBe('Change');
      });

      it('is one short line on phones, with at most 3 faces then "+2", and the button at the end', async () => {
        acmeNames(five);

        const strip = stripOf((await open(`/folders/${acmeId}`)).html);

        expect(strip).toMatch(/<span class="sm:hidden">5 people \+ Owner and Admins<\/span>/);
        expect(strip).toMatch(
          /<span class="max-sm:hidden">Only 5 people can see Acme Corp, plus the Owner and Admins<\/span>/,
        );
        const faces = [...strip.matchAll(/<span[^>]*title="[^"]+"[^>]*>/g)].map(([tag]) => tag);
        expect(faces).toHaveLength(5);
        expect(faces.slice(0, 3).every((tag) => !tag.includes('max-sm:hidden'))).toBe(true);
        expect(faces.slice(3).every((tag) => tag.includes('max-sm:hidden'))).toBe(true);
        expect(strip).toMatch(/<span[^>]*class="[^"]*sm:hidden[^"]*"[^>]*>\+2<\/span>/);
        expect(strip).toMatch(/flex-nowrap/);
        expect(strip).toMatch(/<button[^>]*class="[^"]*shrink-0/);
      });

      it('reads "only the Owner and Admins" on a limited folder that names nobody', async () => {
        acmeNames([]);

        const strip = stripOf((await open(`/folders/${acmeId}`)).html);

        expect(strip).toContain('Only the Owner and Admins can see Acme Corp');
        expect(strip).toContain('Only Owner and Admins');
        expect(strip).not.toContain('title="');
      });

      it('is not on a folder that is not limited itself, which never asks who has access', async () => {
        const before = api.received.length;

        const { html } = await open(`/folders/${contractsId}`);

        expect(html).not.toContain('data-access-strip');
        expect(api.received.slice(before).filter(({ url }) => url.includes('/access'))).toEqual([]);
      });

      it('is left out when who has access cannot be read, the page still showing', async () => {
        api.answer(`/api/v1/folders/${acmeId}/access`, { status: 500, body: '{}' });

        const { response, html } = await open(`/folders/${acmeId}`);

        expect(response.status).toBe(200);
        expect(html).not.toContain('data-access-strip');
        expect(html).toMatch(/<\/h1><span[^>]*>Limited<\/span>/);
      });
    });

    it('keeps Documents current in the sidebar', async () => {
      const { html } = await open(`/folders/${acmeId}`);

      expect(textOf(html, /<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/s)).toBe('Documents');
    });

    it('says uploads land in the open folder and names it on the upload button', async () => {
      const { main } = await open(`/folders/${acmeId}`, [
        document('d2', 'Contract', { id: acmeId, name: 'Acme Corp' }),
      ]);

      expect(main).toContain('1 folder · 7 documents · uploads land in Acme Corp');
      expect(main).toContain('Upload to Acme Corp');
      expect(main).not.toContain('Upload to Documents');
    });

    it('shows someone who may upload an empty folder as an upload box, with a hint about New folder', async () => {
      const { html, main } = await open(`/folders/${invoices10Id}`);

      expect(html).toMatch(/<button[^>]*>.*?Upload to Invoices 10<\/span>/s);
      expect(main).toContain('Drop files here, or click to choose · Any file · up to 100 MB');
      expect(main).toContain('To make a folder inside Invoices 10, choose New › New folder.');
      expect(main).not.toContain('This folder is empty');
    });

    it('shows a Viewer an empty folder as "This folder is empty", without saying where uploads land', async () => {
      api.answerMe(janeAsViewer);

      const { html, main } = await open(`/folders/${invoices10Id}`);

      expect(main).toContain('This folder is empty');
      expect(main).not.toContain('Upload to');
      expect(main).not.toContain('uploads land in');
      expect(html).not.toContain('role="row"');
    });

    it('says the folder is not found when the api has no such folder', async () => {
      api.answer('/api/v1/documents', {
        status: 404,
        body: JSON.stringify({ code: 'folder_not_found' }),
      });
      const response = await fetch(`${web.url}/folders/${unknownId}`, {
        headers: { cookie: api.cookie },
      });
      const main = textOf(await response.text(), /<main[^>]*>(.*?)<\/main>/s);

      expect(main).toContain('Folder not found');
      expect(main).not.toContain('could not be loaded');
    });

    it('says the folder is not found for a malformed id, without asking the api for its documents', async () => {
      const before = api.received.length;

      const { main } = await open('/folders/not-a-folder');

      expect(main).toContain('Folder not found');
      expect(
        api.received.slice(before).filter(({ url }) => url.startsWith('/api/v1/documents')),
      ).toEqual([]);
    });
  });
});
