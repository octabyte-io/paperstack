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

const signedInAs = (role: Role, can = canOf[role]) => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can,
});

const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90', name: 'Ann Lee', deactivated: false };

const ocr = {
  name: 'ocr',
  displayName: 'OCR',
  description: 'Reads the words in scans and photos.',
  version: '1.2.0',
  paperstack: '>=1.0.0',
  scopes: ['documents:read', 'documents:write'],
  events: ['document.version.created'],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'yes',
  settingsSection: null,
  adds: [],
  state: 'installed',
  runs: false,
  installed: {
    version: '1.2.0',
    enabled: false,
    installedAt: '2026-10-21T09:00:00.000Z',
    installedBy: ann,
    switchedAt: null,
    switchedBy: null,
    approvedScopes: [],
    approvedAt: null,
    approvedBy: null,
    missingSettings: [],
  },
  problems: [],
};

const tooNew = {
  ...ocr,
  name: 'too-new',
  displayName: 'Too New',
  description: null,
  version: '2.0.0',
  paperstack: '^1.2.0',
  official: 'no',
  state: 'doesnt_fit',
  installed: null,
  problems: ['It needs PaperStack ^1.2.0, and this is 1.0.0.'],
};

/** The visible text of some HTML: tags stripped, spaces collapsed. */
function textOf(html: string): string {
  return html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text of each element of `html` whose role is `role`, in order. */
const textsWithRole = (html: string, role: string) =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*role="${role}"[^>]*>(.*?)</\\1>`, 'gs'))].map((found) =>
    textOf(found[2] ?? ''),
  );

describe("a plugin's page at /settings/plugins/:name", () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person. */
  async function open(path = '/settings/plugins/ocr') {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    const mainHtml = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';
    return { response, html, mainHtml, main: textOf(mainHtml) };
  }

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
    api.answer('/api/v1/plugins', {
      status: 200,
      body: JSON.stringify({
        paperstackVersion: '1.0.0',
        plugins: [ocr, tooNew],
        unreadable: [],
        kept: [],
      }),
    });
  });

  it.each(['owner', 'admin'] as const)(
    'opens for the %s under Settings, with Plugins current and a path back to it',
    async (role) => {
      api.answerMe(signedInAs(role));

      const { response, html, mainHtml, main } = await open();

      expect(response.status).toBe(200);
      expect(html).toContain('<title>Plugin · PaperStack</title>');
      expect(html).toMatch(
        /<a(?=[^>]*href="\/settings\/plugins")(?=[^>]*aria-current="page")[^>]*>.*?Plugins/s,
      );
      expect(main).toMatch(/^Settings › Plugins OCR/);
      expect(mainHtml).toMatch(/<a[^>]*href="\/settings\/plugins"[^>]*>Plugins<\/a>/);
      expect(pluginRequests().at(-1)?.headers.cookie).toBe(api.cookie);
    },
  );

  it('heads the page with its name, Official badge, state, version and the PaperStack versions it fits, then its next step and ⋯ menu', async () => {
    api.answerMe(signedInAs('owner'));

    const { mainHtml } = await open();

    const header = /<header[^>]*aria-label="OCR"[^>]*>(.*?)<\/header>/s.exec(mainHtml)?.[1] ?? '';
    expect(header).toMatch(/<h1[^>]*>OCR<\/h1>/);
    expect(textOf(header)).toBe(
      'OCR Official Installed Version 1.2.0 · fits PaperStack >=1.0.0 Turn on',
    );
    expect(header).toContain('aria-label="More for OCR"');
  });

  it('shows its tabs, Settings only once installed, and the Overview first', async () => {
    api.answerMe(signedInAs('admin'));

    const installed = await open();
    const notInstalled = await open('/settings/plugins/too-new');

    expect(textsWithRole(installed.mainHtml, 'tab')).toEqual([
      'Overview',
      'Settings',
      'Commands & jobs',
      'Scopes & events',
    ]);
    expect(installed.mainHtml).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Overview/);
    expect(installed.main).toContain('Reads the words in scans and photos.');
    expect(textsWithRole(notInstalled.mainHtml, 'tab')).toEqual([
      'Overview',
      'Commands & jobs',
      'Scopes & events',
    ]);
  });

  it('opens on the tab its address names, as Settings › System links to its jobs', async () => {
    api.answerMe(signedInAs('owner'));

    const { mainHtml } = await open('/settings/plugins/ocr?tab=jobs');

    expect(mainHtml).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Commands &amp; jobs/);
    expect(mainHtml).toMatch(/role="tabpanel"[^>]*aria-label="Commands &amp; jobs"/);
  });

  it('shows no next step for a plugin that can’t take one, and its problems on the Overview', async () => {
    api.answerMe(signedInAs('owner'));

    const { mainHtml, main } = await open('/settings/plugins/too-new');

    const header =
      /<header[^>]*aria-label="Too New"[^>]*>(.*?)<\/header>/s.exec(mainHtml)?.[1] ?? '';
    expect(textOf(header)).toBe('Too New Doesn’t fit Version 2.0.0 · fits PaperStack ^1.2.0');
    expect(main).toContain('Problems It needs PaperStack ^1.2.0, and this is 1.0.0.');
  });

  it('says so for a name no plugin has', async () => {
    api.answerMe(signedInAs('owner'));

    const { response, main, mainHtml } = await open('/settings/plugins/gone');

    expect(response.status).toBe(200);
    expect(main).toContain('There’s no plugin named gone here.');
    expect(mainHtml).toMatch(/<a[^>]*href="\/settings\/plugins"[^>]*>Back to Plugins<\/a>/);
  });

  it("says so when the api can't list the plugins", async () => {
    api.answerMe(signedInAs('owner'));
    api.answer('/api/v1/plugins', {
      status: 500,
      body: JSON.stringify({ code: 'internal_error' }),
    });

    const { main } = await open();

    expect(main).toContain('The plugin could not be loaded');
  });

  it.each(['member', 'viewer'] as const)(
    'shows the %s "no access", without asking the api',
    async (role) => {
      api.answerMe(signedInAs(role));
      const asked = pluginRequests().length;

      const { response, main } = await open();

      expect(response.status).toBe(200);
      expect(main).toContain("You don't have access to this page");
      expect(pluginRequests()).toHaveLength(asked);
    },
  );
});
