import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

type Role = 'owner' | 'admin' | 'member' | 'viewer';

const viewerCan = ['documents.view', 'documents.download'];
const memberCan = [
  ...viewerCan,
  'documents.upload',
  'documents.edit',
  'documents.delete',
  'tags.create',
];
const canOf: Record<Role, string[]> = {
  owner: [...memberCan, 'trash.deleteForGood', 'tags.manage', 'team.view'],
  admin: [...memberCan, 'trash.deleteForGood', 'tags.manage', 'team.view'],
  member: memberCan,
  viewer: viewerCan,
};

const signedInAs = (role: Role) => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: canOf[role],
});

const tag = (id: string, name: string, color: string, documentCount: number) => ({
  id,
  name,
  color,
  documentCount,
  createdAt: '2026-10-10T09:00:00.000Z',
});

const longName = 'Board minutes and resolutions archive 2019 to 2026';

const someTags = [
  tag('t1', 'Acme Corp', 'blue', 12),
  tag('t2', longName, 'indigo', 1),
  tag('t3', 'Invoice', 'green', 0),
];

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

/** The accessible name of every button in `html` (its aria-label, else its text), in order. */
const buttonNames = (html: string) =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map(
    (button) => /aria-label="([^"]*)"/.exec(button[1] ?? '')?.[1] ?? textOf(button[0], /(.*)/s),
  );

describe('the Tags page at /tags', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person. */
  async function open(path: string) {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    const mainHtml = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';
    return {
      response,
      html,
      mainHtml,
      main: textOf(html, /<main[^>]*>(.*?)<\/main>/s),
      sidebar: textOf(html, /<aside[^>]*>(.*?)<\/aside>/s),
    };
  }

  const answerTags = (items: object[], nextCursor: string | null = null) => {
    api.answer('/api/v1/tags', { status: 200, body: JSON.stringify({ items, nextCursor }) });
  };

  /** The tag-list requests the fake api received, as their query strings, leaving out the sidebar's. */
  const tagQueries = () =>
    api.received
      .filter(({ url }) => url.startsWith('/api/v1/tags'))
      .map(({ url }) => new URL(url, 'http://fake').searchParams)
      .filter((query) => !query.has('limit'))
      .map((query) => query.toString());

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

  beforeEach(() => {
    answerTags(someTags);
  });

  it.each(['owner', 'admin', 'member', 'viewer'] as const)(
    'shows the %s a Tags link under Documents, current on the Tags page',
    async (role) => {
      api.answerMe(signedInAs(role));

      const documents = await open('/');
      const tags = await open('/tags');

      expect(documents.sidebar).toMatch(/^Documents Tags /);
      expect(documents.html).toMatch(/<a(?=[^>]*href="\/tags")[^>]*>.*?Tags/s);
      expect(tags.response.status).toBe(200);
      expect(tags.html).toContain('<title>Tags · PaperStack</title>');
      expect(textOf(tags.html, /<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/s)).toBe('Tags');
    },
  );

  it('lists each tag as a chip with its document count, a long name cut off with its full name on hover', async () => {
    api.answerMe(signedInAs('member'));

    const { html, main } = await open('/tags');
    const rows = [...html.matchAll(/<div[^>]*role="row"[^>]*data-tag="(\w+)"/g)];

    expect(rows.map((row) => row[1])).toEqual(['t1', 't2', 't3']);
    expect(main).toContain('Acme Corp 12 documents');
    expect(main).toContain(`${longName} 1 document`);
    expect(main).toContain('Invoice No documents');
    expect(html).toMatch(
      new RegExp(`<span[^>]*title="${longName}"[^>]*class="[^"]*max-w-44[^"]*"`, 's'),
    );
    expect(html).toMatch(/class="[^"]*bg-green-100 text-green-800[^"]*"[^>]*>.*?Invoice/s);
  });

  it.each(['owner', 'admin', 'member'] as const)('offers the %s New tag', async (role) => {
    api.answerMe(signedInAs(role));

    const { mainHtml, main } = await open('/tags');

    expect(buttonNames(mainHtml).slice(0, 2)).toEqual(['New tag', 'Sort: Name A–Z']);
    expect(main).not.toContain('can create them');
  });

  it.each(['owner', 'admin'] as const)(
    'lets the %s rename each tag from its name, recolor it from its dot and delete it from its ⋯ menu',
    async (role) => {
      api.answerMe(signedInAs(role));

      const { mainHtml } = await open('/tags');

      expect(buttonNames(mainHtml)).toEqual([
        'New tag',
        'Sort: Name A–Z',
        'Change the color of Acme Corp',
        'Rename Acme Corp',
        'More for Acme Corp',
        `Change the color of ${longName}`,
        `Rename ${longName}`,
        `More for ${longName}`,
        'Change the color of Invoice',
        'Rename Invoice',
        'More for Invoice',
      ]);
    },
  );

  it('offers a Member only New tag, with no rename, recolor or delete', async () => {
    api.answerMe(signedInAs('member'));

    const { mainHtml } = await open('/tags');

    expect(buttonNames(mainHtml)).toEqual(['New tag', 'Sort: Name A–Z']);
  });

  it('shows a Viewer the table with only the sort button, and a note saying who can change tags', async () => {
    api.answerMe(signedInAs('viewer'));

    const { mainHtml, main } = await open('/tags');

    expect(buttonNames(mainHtml)).toEqual(['Sort: Name A–Z']);
    expect(main).toContain('Acme Corp');
    expect(main).toContain('You can see tags. Owners, Admins and Members can create them.');
  });

  it.each([
    ['member', ['New tag']],
    ['viewer', []],
  ] as const)(
    'shows the %s a short empty note when there are no tags, with New tag only to create',
    async (role, buttons) => {
      api.answerMe(signedInAs(role));
      answerTags([]);

      const { mainHtml, main } = await open('/tags');

      expect(main).toContain('No tags yet');
      expect(buttonNames(mainHtml)).toEqual(buttons);
    },
  );

  it('searches tags with q, keeping it in the search box', async () => {
    api.answerMe(signedInAs('member'));
    answerTags([someTags[2] ?? {}]);

    const { html, main } = await open('/tags?q=voic');

    expect(tagQueries().at(-1)).toBe('q=voic');
    expect(html).toMatch(/<input[^>]*name="q"[^>]*value="voic"/s);
    expect(main).toContain('Invoice');
  });

  it('sorts by name from the Tag heading and by most used from the Documents heading, keeping q', async () => {
    api.answerMe(signedInAs('viewer'));

    const { html } = await open('/tags?q=acme');

    expect(html).toMatch(
      /<div role="columnheader" aria-sort="ascending"[^>]*><a[^>]*href="\/tags\?q=acme"[^>]*>Tag/s,
    );
    expect(html).toMatch(
      /<div role="columnheader"[^>]*><a[^>]*href="\/tags\?q=acme&amp;sort=most_used"[^>]*>Documents/s,
    );
  });

  it.each([
    ['most_used', 'Most used', 'Documents'],
    ['newest', 'Newest', undefined],
  ] as const)(
    'asks the api for the tags sorted by %s, naming it on the sort button',
    async (sort, label, sortedHeading) => {
      api.answerMe(signedInAs('viewer'));

      const { html, mainHtml } = await open(`/tags?q=acme&sort=${sort}`);

      expect(tagQueries().at(-1)).toBe(`q=acme&sort=${sort}`);
      expect(buttonNames(mainHtml)).toEqual([`Sort: ${label}`]);
      expect(html).toMatch(new RegExp(`<button[^>]*aria-label="Sort: ${label}"`));
      expect(html).toContain(`<input type="hidden" name="sort" value="${sort}"/>`);
      expect(
        [...html.matchAll(/role="columnheader" aria-sort="descending"[^>]*>(.*?)<\/div>/gs)].map(
          (heading) => textOf(heading[0], /(.*)/s),
        ),
      ).toEqual(sortedHeading ? [expect.stringContaining(sortedHeading)] : []);
    },
  );

  it('sorts by name when the address asks for a sort it does not know', async () => {
    api.answerMe(signedInAs('viewer'));

    const { mainHtml } = await open('/tags?sort=color');

    expect(tagQueries().at(-1)).toBe('');
    expect(buttonNames(mainHtml)).toEqual(['Sort: Name A–Z']);
  });

  it('says when no tag matches the search', async () => {
    api.answerMe(signedInAs('viewer'));
    answerTags([]);

    const { main } = await open('/tags?q=zebra');

    expect(main).toContain('No tag matches “zebra”.');
    expect(main).not.toContain('No tags yet');
  });

  it('offers Show more while there are more tags', async () => {
    api.answerMe(signedInAs('viewer'));
    answerTags(someTags, 'next-page');

    expect((await open('/tags')).main).toContain('Show more');
  });

  it('asks the api for the tags as the visitor', async () => {
    api.answerMe(signedInAs('viewer'));

    await open('/tags');
    const asked = api.received.filter(({ url }) => url.startsWith('/api/v1/tags')).at(-1);

    expect(asked?.method).toBe('GET');
    expect(asked?.headers.cookie).toBe(api.cookie);
  });

  it.each(['owner', 'viewer'] as const)(
    "lists the organization's 6 most-used tags under the sidebar's Tags link for the %s, each with its dot and count, linking to its tag filter",
    async (role) => {
      api.answerMe(signedInAs(role));
      const seven = ['red', 'blue', 'green', 'amber', 'teal', 'pink', 'gray'].map((color, at) =>
        tag(`m${String(at)}`, `Tag ${String(at)}`, color, 40 - at),
      );
      answerTags(seven, 'next-page');

      const { html, sidebar } = await open('/');
      const asked = api.received.filter(({ url }) => url.startsWith('/api/v1/tags')).at(-1);
      const links = [...html.matchAll(/<a[^>]*href="(\/\?tag=\w+)"[^>]*>(.*?)<\/a>/gs)].map(
        (link) => [link[1], textOf(link[2] ?? '', /(.*)/s)],
      );

      expect(new URL(asked?.url ?? '', 'http://fake').searchParams.toString()).toBe(
        'sort=most_used&limit=6',
      );
      expect(links).toEqual([
        ['/?tag=m0', 'Tag 0 40'],
        ['/?tag=m1', 'Tag 1 39'],
        ['/?tag=m2', 'Tag 2 38'],
        ['/?tag=m3', 'Tag 3 37'],
        ['/?tag=m4', 'Tag 4 36'],
        ['/?tag=m5', 'Tag 5 35'],
      ]);
      expect(sidebar).toMatch(/^Documents Tags Tag 0 40 .*Tag 5 35 Inbox/);
      expect(html).toMatch(/<a[^>]*href="\/\?tag=m0"[^>]*>\s*<span[^>]*class="[^"]*bg-tag-red/s);
    },
  );

  it("shows no tags under the sidebar's Tags link when the organization has none", async () => {
    api.answerMe(signedInAs('member'));
    answerTags([]);

    const { html, sidebar } = await open('/');

    expect(sidebar).toMatch(/^Documents Tags Inbox/);
    expect(html).not.toContain('?tag=');
  });

  it("opens a tag's documents from its count on the Tags page, even when it has none", async () => {
    api.answerMe(signedInAs('viewer'));

    const { mainHtml } = await open('/tags');

    expect(mainHtml).toMatch(/<a[^>]*href="\/\?tag=t1"[^>]*>12 documents<\/a>/);
    expect(mainHtml).toMatch(/<a[^>]*href="\/\?tag=t2"[^>]*>1 document<\/a>/);
    expect(mainHtml).toMatch(/<a[^>]*href="\/\?tag=t3"[^>]*>No documents<\/a>/);
  });

  it('says so when the tags could not be loaded', async () => {
    api.answerMe(signedInAs('viewer'));
    api.answer('/api/v1/tags', { status: 500, body: '{}' });

    expect((await open('/tags')).main).toContain('The tags could not be loaded');
  });
});
