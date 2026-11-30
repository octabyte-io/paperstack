import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

type Role = 'owner' | 'admin' | 'member' | 'viewer';

const viewerCan = ['documents.view', 'documents.download'];
const memberCan = [...viewerCan, 'documents.upload', 'documents.edit', 'tags.create'];
const adminCan = [
  ...memberCan,
  'tags.manage',
  'fields.manage',
  'team.view',
  'organization.editSettings',
  'email.sendTest',
];
const canOf: Record<Role, string[]> = {
  owner: adminCan,
  admin: adminCan,
  member: memberCan,
  viewer: viewerCan,
};

const signedInAs = (role: Role, can = canOf[role]) => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can,
});

const field = (id: string, name: string, type: string, documentCount: number) => ({
  id,
  name,
  type,
  documentCount,
});

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Each element of `html` whose `role` is one of `roles`, as its inner HTML, in order. */
function withRole(html: string, roles: string): string[] {
  return [...html.matchAll(new RegExp(`<(\\w+)[^>]*role="(?:${roles})"[^>]*>`, 'g'))].map(
    (start) => {
      const tag = start[1] ?? '';
      const from = start.index + start[0].length;
      const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g');
      tags.lastIndex = from;
      let depth = 1;
      for (let found = tags.exec(html); found; found = tags.exec(html)) {
        depth += found[1] ? -1 : 1;
        if (depth === 0) return html.slice(from, found.index);
      }
      return html.slice(from);
    },
  );
}

/** Every table row of `html` (the header first), as its cells' text. */
const rowsOf = (html: string) =>
  withRole(html, 'row').map((row) =>
    withRole(row, 'cell|columnheader').map((cell) => textOf(cell, /(.*)/s)),
  );

/** The "New field" button's opening tag in `html`, or ''. */
const newFieldButton = (html: string) =>
  /<button[^>]*>(?:(?!<\/button>).)*New field<\/button>/s.exec(html)?.[0] ?? '';

describe('the Settings › Fields page at /settings/fields', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person. */
  async function open(path = '/settings/fields') {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    const mainHtml = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';
    return { response, html, mainHtml, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  const answerFields = (items: object[]) => {
    api.answer('/api/v1/fields', {
      status: 200,
      body: JSON.stringify({ items, nextCursor: null }),
    });
  };

  const fieldRequests = () => api.received.filter(({ url }) => url === '/api/v1/fields');

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/organization', {
      status: 200,
      body: JSON.stringify({ id: 'o1', name: 'Acme Inc.', slug: 'acme-inc', logoUrl: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  beforeEach(() => {
    answerFields([
      field('f1', 'Invoice Number', 'text', 128),
      field('f2', 'Amount', 'number', 1),
      field('f3', 'Vendor', 'text', 0),
      { ...field('f4', 'Reviewer', 'user', 2), allowMultiple: false },
      { ...field('f5', 'Approvers', 'user', 0), allowMultiple: true },
    ]);
  });

  it.each(['owner', 'admin'] as const)(
    'shows the %s a Fields section in Settings, current on its page',
    async (role) => {
      api.answerMe(signedInAs(role));

      const organization = await open('/settings/organization');
      const fields = await open();

      expect(organization.html).toMatch(/<a(?=[^>]*href="\/settings\/fields")[^>]*>.*?Fields/s);
      expect(fields.response.status).toBe(200);
      expect(fields.html).toContain('<title>Fields settings · PaperStack</title>');
      expect(fields.html).toMatch(
        /<a(?=[^>]*href="\/settings\/fields")(?=[^>]*aria-current="page")[^>]*>.*?Fields/s,
      );
    },
  );

  it("lists every field in the list's order with its type and document count", async () => {
    api.answerMe(signedInAs('owner'));

    const { mainHtml } = await open();

    expect(rowsOf(mainHtml)).toEqual([
      ['Order', 'Field', 'Type', 'Documents', 'Actions'],
      ['', 'Invoice Number Text · 128 documents', 'Text', '128 documents', ''],
      ['', 'Amount Number · 1 document', 'Number', '1 document', ''],
      ['', 'Vendor Text · No documents', 'Text', 'No documents', ''],
      ['', 'Reviewer User · 2 documents', 'User', '2 documents', ''],
      ['', 'Approvers User · many · No documents', 'User · many', 'No documents', ''],
    ]);
    expect(mainHtml).toContain('aria-label="Drag to move Amount"');
    expect(mainHtml).toContain('aria-label="More for Amount"');
  });

  it('offers "New field" below 100 fields', async () => {
    api.answerMe(signedInAs('owner'));

    const { mainHtml, main } = await open();

    expect(newFieldButton(mainHtml)).not.toMatch(/^<button[^>]* disabled=""/);
    expect(main).not.toContain('the most fields allowed');
  });

  it('turns "New field" off at 100 fields with a note', async () => {
    api.answerMe(signedInAs('admin'));
    answerFields(
      Array.from({ length: 100 }, (_, n) =>
        field(`f${String(n)}`, `Field ${String(n)}`, 'text', 0),
      ),
    );

    const { mainHtml, main } = await open();

    expect(newFieldButton(mainHtml)).toMatch(/^<button[^>]* disabled=""/);
    expect(main).toContain(
      'Your organization has the most fields allowed (100). Delete one to add another.',
    );
  });

  it('explains what fields are, with a "New field" button, when there are none yet', async () => {
    api.answerMe(signedInAs('owner'));
    answerFields([]);

    const { mainHtml, main } = await open();

    expect(main).toContain('No fields yet');
    expect(main).toContain(
      'Fields are named blanks, like “Invoice Number” or “Amount”, that everyone fills in on documents.',
    );
    expect(newFieldButton(mainHtml)).not.toBe('');
    expect(mainHtml).not.toContain('role="table"');
  });

  it("says so when the api can't list the fields", async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/fields', { status: 500, body: JSON.stringify({ code: 'internal_error' }) });

    const { main } = await open();

    expect(main).toContain('The fields could not be loaded');
  });

  it.each(['member', 'viewer'] as const)(
    'shows the %s "no access" at /settings/fields, without asking the api',
    async (role) => {
      api.answerMe(signedInAs(role));
      const asked = fieldRequests().length;

      const { response, main } = await open();

      expect(response.status).toBe(200);
      expect(main).toContain("You don't have access to this page");
      expect(fieldRequests()).toHaveLength(asked);
    },
  );

  it('shows no Fields section to someone who may edit organization settings but not manage fields', async () => {
    api.answerMe(
      signedInAs(
        'admin',
        adminCan.filter((action) => action !== 'fields.manage'),
      ),
    );
    const asked = fieldRequests().length;

    const organization = await open('/settings/organization');
    const fields = await open();

    expect(organization.html).not.toMatch(/<a[^>]*href="\/settings\/fields"/);
    expect(fields.main).toContain("You don't have access to this page");
    expect(fieldRequests()).toHaveLength(asked);
  });

  describe("a field's options page at /settings/fields/:id", () => {
    beforeEach(() => {
      answerFields([
        field('f1', 'Invoice Number', 'text', 128),
        {
          ...field('f4', 'Department', 'select', 3),
          options: [
            { id: 'o1', name: 'Finance', color: 'green', documentCount: 2 },
            { id: 'o2', name: 'Legal', color: 'blue', documentCount: 1 },
          ],
        },
        { ...field('f5', 'Regions', 'multi_select', 0), options: [] },
      ]);
    });

    it.each(['owner', 'admin'] as const)(
      'shows the %s its options as a path under Settings › Fields, with their counts',
      async (role) => {
        api.answerMe(signedInAs(role));

        const { response, mainHtml, main } = await open('/settings/fields/f4');

        expect(response.status).toBe(200);
        expect(main).toMatch(/^Settings › Fields Department/);
        expect(mainHtml).toMatch(/<a[^>]*href="\/settings\/fields"[^>]*>Fields<\/a>/);
        expect(rowsOf(mainHtml)).toEqual([
          ['Order', 'Option', 'Move', 'Documents', 'Actions'],
          ['', 'Finance', '', '2 documents', ''],
          ['', 'Legal', '', '1 document', ''],
        ]);
        expect(mainHtml).toContain('aria-label="Drag to move Finance"');
        expect(mainHtml).toContain('aria-label="Move Legal up"');
        expect(mainHtml).toContain('aria-label="More for Legal"');
      },
    );

    it('says a field with no options has none yet', async () => {
      api.answerMe(signedInAs('owner'));

      const { main } = await open('/settings/fields/f5');

      expect(main).toContain('Regions has no options yet. Add the first one below.');
    });

    it('says so for a field that is gone or has no options', async () => {
      api.answerMe(signedInAs('owner'));

      for (const id of ['f1', 'gone']) {
        const { main } = await open(`/settings/fields/${id}`);
        expect(main).toContain("This field doesn't exist or has no options.");
      }
    });

    it.each([
      ['a member', signedInAs('member')],
      ['a viewer', signedInAs('viewer')],
      [
        'an admin without fields.manage',
        signedInAs(
          'admin',
          adminCan.filter((action) => action !== 'fields.manage'),
        ),
      ],
    ])('shows %s "no access", without asking the api', async (_, who) => {
      api.answerMe(who);
      const asked = fieldRequests().length;

      const { main } = await open('/settings/fields/f4');

      expect(main).toContain("You don't have access to this page");
      expect(fieldRequests()).toHaveLength(asked);
    });
  });
});
