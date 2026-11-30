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
  'plugins.manage',
];
const canOf: Record<Role, string[]> = {
  owner: adminCan,
  admin: adminCan,
  member: memberCan,
  viewer: viewerCan,
};

const signedInAs = (role: Role) => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: canOf[role],
});

const hello = {
  name: 'hello',
  displayName: 'Hello',
  description: 'Says hello in the worker’s log.',
  version: '1.0.0',
  paperstack: '>=0.2.0 <1.0.0',
  scopes: ['documents:read'],
  events: [],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  adds: [],
  state: 'available',
  runs: false,
  installed: null,
  problems: [],
};

const tooNew = {
  name: 'too-new',
  displayName: 'Too New',
  description: null,
  version: '2.0.0',
  paperstack: '^1.2.0',
  scopes: ['documents:read', 'documents:write', 'trash:delete'],
  events: ['document.created'],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  adds: [],
  state: 'doesnt_fit',
  runs: false,
  installed: null,
  problems: ['It needs PaperStack ^1.2.0, and this is 0.9.0.'],
};

const broken = {
  folder: 'broken-plugin',
  problems: ['manifest.json has no "version".', 'Unknown scope "documents:everything".'],
};

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/ ([,.])/g, '$1')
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

describe('Settings → Plugins at /settings/plugins', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person. */
  async function open(path = '/settings/plugins') {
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
      sections: textOf(html, /<ul[^>]*aria-label="Settings sections"[^>]*>(.*?)<\/ul>/s),
      region: (label: string) =>
        textOf(
          mainHtml,
          new RegExp(`<section[^>]*aria-label="${label}"[^>]*>(.*?)</section>`, 's'),
        ),
    };
  }

  const answerPlugins = (
    plugins: object[],
    unreadable: object[] = [],
    paperstackVersion = '0.9.0',
  ) => {
    api.answer('/api/v1/plugins', {
      status: 200,
      body: JSON.stringify({ paperstackVersion, plugins, unreadable, kept: [] }),
    });
  };

  const pluginRequests = () => api.received.filter(({ url }) => url === '/api/v1/plugins');

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  beforeEach(() => {
    answerPlugins([hello, tooNew], [broken]);
  });

  it.each(['owner', 'admin'] as const)(
    'shows the %s a Plugins section in Settings, current on its page',
    async (role) => {
      api.answerMe(signedInAs(role));

      const { response, html, sections } = await open();

      expect(response.status).toBe(200);
      expect(html).toContain('<title>Plugins · PaperStack</title>');
      expect(sections).toContain('Plugins');
      expect(html).toMatch(
        /<a(?=[^>]*href="\/settings\/plugins")(?=[^>]*aria-current="page")[^>]*>.*?Plugins/s,
      );
      expect(pluginRequests().at(-1)?.headers.cookie).toBe(api.cookie);
    },
  );

  it('lists every plugin with its version, state pill and scopes, the strong ones marked', async () => {
    api.answerMe(signedInAs('owner'));

    const { mainHtml } = await open();

    expect(rowsOf(mainHtml)).toEqual([
      ['Plugin', 'Version', 'State', 'Scopes', 'Actions'],
      [
        'Hello Says hello in the worker’s log. 1.0.0 · 1 scope',
        '1.0.0',
        'Not installed',
        '1 scope',
        '',
      ],
      ['Too New 2.0.0 · 3 scopes · 2 strong', '2.0.0', 'Doesn’t fit', '3 scopes 2 strong', ''],
    ]);
    expect(mainHtml).toMatch(
      /title="Upload, change and delete documents\. Delete documents in the trash for good\."[^>]*>2 strong/,
    );
    expect(mainHtml).toContain('aria-label="More for Too New"');
  });

  it("names the plugins that can't run here, with the versions a misfit needs", async () => {
    api.answerMe(signedInAs('owner'));

    const { region } = await open();

    expect(region('Can’t run here')).toBe(
      'Can’t run here Too New needs PaperStack ^1.2.0, this is 0.9.0.',
    );
  });

  it('names a plugin made for 0.x as such on a 1.x PaperStack, with what to do', async () => {
    api.answerMe(signedInAs('owner'));
    answerPlugins([{ ...tooNew, paperstack: '^0.12.0' }], [], '1.0.0');

    const { region } = await open();

    expect(region('Can’t run here')).toBe(
      'Can’t run here Too New was made for PaperStack 0.x and needs ^0.12.0; this is 1.0.0. Ask its author for a 1.x version.',
    );
  });

  it("lists each folder that can't be read in its own box, with every problem", async () => {
    api.answerMe(signedInAs('owner'));

    const { region } = await open();

    expect(region('Can’t be read')).toBe(
      'Can’t be read broken-plugin manifest.json has no "version". Unknown scope "documents:everything".',
    );
  });

  it('shows neither box when every plugin can run and be read', async () => {
    api.answerMe(signedInAs('owner'));
    answerPlugins([hello]);

    const { mainHtml } = await open();

    expect(mainHtml).not.toContain('aria-label="Can’t run here"');
    expect(mainHtml).not.toContain('aria-label="Can’t be read"');
  });

  it('says where plugins go and how to pick one up, with the restart line', async () => {
    api.answerMe(signedInAs('admin'));
    answerPlugins([]);

    const { main, mainHtml } = await open();

    expect(main).toContain('No plugins yet');
    expect(main).toContain(
      'Put a plugin’s folder in the plugins folder next to compose.yaml, then run docker compose restart api worker to pick it up.',
    );
    expect(main).toContain('Added a plugin? Restart PaperStack to see it.');
    expect(mainHtml).not.toContain('role="table"');
  });

  it('keeps the restart line under a list of plugins too', async () => {
    api.answerMe(signedInAs('owner'));

    const { main } = await open();

    expect(main).toContain('Added a plugin? Restart PaperStack to see it.');
  });

  it("says so when the api can't list the plugins", async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/plugins', {
      status: 500,
      body: JSON.stringify({ code: 'internal_error' }),
    });

    const { main } = await open();

    expect(main).toContain('The plugins could not be loaded');
  });

  it.each(['member', 'viewer'] as const)(
    'shows the %s no Plugins section and "no access", without asking the api',
    async (role) => {
      api.answerMe(signedInAs(role));
      const asked = pluginRequests().length;

      const { response, main, sections } = await open();

      expect(response.status).toBe(200);
      expect(main).toContain("You don't have access to this page");
      expect(sections).not.toContain('Plugins');
      expect(pluginRequests()).toHaveLength(asked);
    },
  );
});
