import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const canOf = {
  owner: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.delete',
    'trash.deleteForGood',
  ],
  member: ['documents.view', 'documents.download', 'documents.upload', 'documents.delete'],
  viewer: ['documents.view', 'documents.download'],
};

const signedInAs = (role: 'owner' | 'member' | 'viewer') => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: canOf[role],
});

const trashed = (id: string, title: string, deletedAt: string, deletedForGoodAt: string) => ({
  id,
  title,
  fileName: `${title}.pdf`,
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  deletedAt,
  deletedBy: { id: 'u2', name: 'Lina Park', deactivated: false },
  deletedForGoodAt,
  leftToOwnerAndAdmins: false,
  limited: false,
  peopleWithAccess: null,
});

const twoTrashed = [
  trashed('t2', 'March electricity bill', '2026-10-10T09:00:00.000Z', '2026-11-09T09:00:00.000Z'),
  trashed('t1', 'Old lease', '2026-09-20T09:00:00.000Z', '2026-10-20T09:00:00.000Z'),
];

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text of every button in `html`, in order. */
const buttonLabels = (html: string) =>
  [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((button) => textOf(button[0], /(.*)/s));

describe('the Trash page at /trash', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person. */
  async function open(path: string) {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return {
      response,
      html,
      main: textOf(html, /<main[^>]*>(.*?)<\/main>/s),
      sidebar: textOf(html, /<aside[^>]*>(.*?)<\/aside>/s),
    };
  }

  const answerTrash = (items: object[], nextCursor: string | null = null) => {
    api.answer('/api/v1/trash', { status: 200, body: JSON.stringify({ items, nextCursor }) });
  };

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
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: 0 }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  describe('for a Member', () => {
    beforeEach(() => {
      api.answerMe(signedInAs('member'));
      answerTrash(twoTrashed);
    });

    it('shows Trash in the sidebar under Documents, current on the Trash page', async () => {
      const documents = await open('/');
      const trash = await open('/trash');

      expect(documents.html).toMatch(/<a(?=[^>]*href="\/trash")[^>]*>.*?Trash/s);
      expect(documents.sidebar).not.toContain('Trash Soon');
      expect(trash.response.status).toBe(200);
      expect(trash.html).toContain('<title>Trash · PaperStack</title>');
      expect(textOf(trash.html, /<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/s)).toBe('Trash');
    });

    it('lists the trash newest-trashed first, each row with its title, when and who', async () => {
      const { html, main } = await open('/trash');
      const rows = [...html.matchAll(/<div[^>]*role="row"[^>]*data-trashed="(\w+)"/g)];
      const firstRow = textOf(html, /(<div[^>]*data-trashed="t2".*?)<div[^>]*data-trashed="t1"/s);

      expect(main).toContain('Trash');
      expect(main).toContain('Deleted documents stay here for a limited time');
      expect(main).not.toContain('30 days');
      expect(rows.map((row) => row[1])).toEqual(['t2', 't1']);
      expect(firstRow).toContain('March electricity bill');
      expect(firstRow).toContain('by LP Lina Park');
      expect(firstRow).not.toContain('Deactivated');
      expect(html).toContain('dateTime="2026-10-10T09:00:00.000Z"');
    });

    it('greys who deleted a document when they are deactivated, and says so', async () => {
      const [first] = twoTrashed;
      answerTrash([{ ...first, deletedBy: { id: 'u2', name: 'Lina Park', deactivated: true } }]);
      const { html, main } = await open('/trash');

      expect(main).toContain('by LP Lina Park · Deactivated');
      expect(html).toMatch(/grayscale[^>]*>LP</);
    });

    it('offers Restore on each row and nothing that deletes for good', async () => {
      const { html } = await open('/trash');

      expect(buttonLabels(html).filter((label) => label === 'Restore')).toHaveLength(2);
      expect(html).not.toContain('Delete for good');
      expect(html).not.toContain('Empty trash');
    });

    it('has no details panel and no download', async () => {
      const { html } = await open('/trash');

      expect(html).not.toContain('/download');
      expect(html).not.toMatch(/<div[^>]*role="row"[^>]*tabindex="0"/);
    });

    it('offers Show more while the trash has more pages', async () => {
      answerTrash(twoTrashed, 'next-page');

      expect((await open('/trash')).main).toContain('Show more');
    });

    it('says when the trash is empty', async () => {
      answerTrash([]);

      expect((await open('/trash')).main).toContain('The trash is empty.');
    });

    it('asks the api for the trash as the visitor', async () => {
      await open('/trash');
      const asked = api.received.filter(({ url }) => url.startsWith('/api/v1/trash')).at(-1);

      expect(asked?.method).toBe('GET');
      expect(asked?.headers.cookie).toBe(api.cookie);
    });

    it('shows the no-access state when the api refuses the role', async () => {
      api.answer('/api/v1/trash', {
        status: 403,
        body: JSON.stringify({ status: 403, code: 'not_allowed' }),
      });

      expect((await open('/trash')).main).toContain("You don't have access to this page");
    });

    it('says so when the trash could not be loaded', async () => {
      api.answer('/api/v1/trash', { status: 500, body: '{}' });

      expect((await open('/trash')).main).toContain('The trash could not be loaded');
    });
  });

  describe('for an Owner (or Admin)', () => {
    beforeEach(() => {
      api.answerMe(signedInAs('owner'));
      answerTrash(twoTrashed);
    });

    it('offers Restore and Delete for good on each row, and Empty trash', async () => {
      const { html } = await open('/trash');
      const firstRow = buttonLabels(
        /(<div[^>]*data-trashed="t2".*?)<div[^>]*data-trashed="t1"/s.exec(html)?.[1] ?? '',
      );

      expect(firstRow).toEqual(['Restore', 'Delete for good']);
      expect(buttonLabels(html).filter((label) => label === 'Delete for good')).toHaveLength(2);
      expect(buttonLabels(html)).toContain('Empty trash');
    });

    it('offers no Empty trash when the trash is empty', async () => {
      answerTrash([]);

      expect(buttonLabels((await open('/trash')).html)).not.toContain('Empty trash');
    });
  });

  describe('for a Viewer', () => {
    beforeEach(() => {
      api.answerMe(signedInAs('viewer'));
      answerTrash(twoTrashed);
    });

    it('has no Trash in the sidebar', async () => {
      expect((await open('/')).sidebar).not.toContain('Trash');
    });

    it('shows the no-access state on the Trash page without asking the api', async () => {
      const before = api.received.filter(({ url }) => url.startsWith('/api/v1/trash')).length;

      const { response, main } = await open('/trash');

      expect(response.status).toBe(200);
      expect(main).toContain("You don't have access to this page");
      expect(api.received.filter(({ url }) => url.startsWith('/api/v1/trash'))).toHaveLength(
        before,
      );
    });
  });
});
