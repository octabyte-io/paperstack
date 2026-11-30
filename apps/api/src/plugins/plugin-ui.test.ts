import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addGreeter } from '../testing/call-plugins.js';
import { callApi } from '../testing/folder-access.js';
import { install, type UIHarness } from '../testing/plugin-ui-harness.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// `GET /api/v1/plugin-ui` (ADR 0101): what the document page draws for each plugin that runs in
// the person's organization, official or not, narrowed to the entries whose call the person's role
// lets through. Plugins are saved straight in the database, as an install would, so no worker runs.

/** The ui block given to each test plugin: an entry at every point, each kind of call. */
const ui = {
  file: 'dist/ui.js',
  toolbar: [{ key: 'say-hi', label: 'Say hi', icon: 'hand', call: 'greet' }],
  actions: [
    { key: 'stamp', label: 'Stamp it', icon: 'stamp', call: 'stamp', confirm: 'Stamp it?' },
    { key: 'inspect', label: 'Inspect it', icon: 'search', call: 'inspect' },
  ],
  sections: [{ key: 'greeting', title: 'Greeting', call: 'greet' }],
};

/** The UI file the ui block names. */
const uiFiles = { 'dist/ui.js': 'export const sections = {};\n' };

/** What `plugin-ui` answers `cookie`: its status and body. */
async function pluginUI(harness: UIHarness, cookie: string) {
  const answer = await callApi(harness.url, cookie, 'GET', '/api/v1/plugin-ui');
  return { status: answer.status, body: JSON.parse(answer.text) as unknown };
}

const sayHi = {
  key: 'say-hi',
  label: 'Say hi',
  icon: 'hand',
  call: 'greet',
  kind: 'read',
  confirm: null,
};
const stamp = {
  key: 'stamp',
  label: 'Stamp it',
  icon: 'stamp',
  call: 'stamp',
  kind: 'change',
  confirm: 'Stamp it?',
};
const inspect = {
  key: 'inspect',
  label: 'Inspect it',
  icon: 'search',
  call: 'inspect',
  kind: 'change',
  confirm: null,
};
/** The ADR 0107 points, which these plugins don't use. */
const nothingNew = { tabs: [], facts: [], listActions: [], rowMenu: [] };
const sections = [{ key: 'greeting', title: 'Greeting', call: 'greet', kind: 'read' }];

describe('the plugin UI of an organization', () => {
  const folder = TestPluginsFolder.make();
  let harness: UIHarness;
  const cookies: Partial<Record<'owner' | 'admin' | 'member' | 'viewer', string>> = {};
  const cookieOf = (role: keyof typeof cookies) => cookies[role] ?? '';

  beforeAll(async () => {
    // Hello and Auto-tag are on PaperStack's list of official plugins; Greeter is not.
    await addGreeter(folder, 'hello', { displayName: 'Hello', version: '1.2.0', ui }, uiFiles);
    await addGreeter(folder, 'greeter', { ui }, uiFiles);
    // Auto-tag and Needy (not official) wait for a required setting.
    const settings = [{ key: 'apiKey', type: 'secret', label: 'API key', required: true }];
    await addGreeter(folder, 'auto-tag', { ui, settings }, uiFiles);
    await addGreeter(folder, 'needy', { ui, settings }, uiFiles);
    // The folder holds the very copies PaperStack was built with.
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      builtPlugins: folder.path,
    });
    cookies.owner = harness.cookie;
    for (const role of ['admin', 'member', 'viewer'] as const) {
      const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
        name: `A ${role}`,
        email: `${role}@example.com`,
      });
      cookies[role] = await signIn(harness.url, person);
    }
    await install(harness, 'hello', true);
    await install(harness, 'greeter', true);
    await install(harness, 'auto-tag', true);
    await install(harness, 'needy', true);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it.each([
    ['owner', [sayHi], [stamp, inspect]],
    ['admin', [sayHi], [stamp, inspect]],
    ['member', [sayHi], [stamp]],
    ['viewer', [sayHi], []],
  ] as const)(
    'gives the %s the entries their role lets through, with no settings or scopes',
    async (role, toolbar, actions) => {
      expect(await pluginUI(harness, cookieOf(role))).toEqual({
        status: 200,
        body: {
          plugins: [
            {
              name: 'greeter',
              displayName: 'Greeter',
              version: '1.0.0',
              // Not official: never native, so no UI file address; its section shows in its frame.
              file: null,
              css: null,
              frame: expect.stringMatching(
                /^\/api\/v1\/plugins\/greeter\/ui\/[0-9a-f]{64}\/frame$/u,
              ) as unknown,
              toolbar,
              actions,
              sections,
              ...nothingNew,
            },
            {
              name: 'hello',
              displayName: 'Hello',
              version: '1.2.0',
              file: expect.stringMatching(
                /^\/api\/v1\/plugins\/hello\/ui\/[0-9a-f]+\.js$/u,
              ) as unknown,
              css: null,
              frame: null,
              toolbar,
              actions,
              sections,
              ...nothingNew,
            },
          ],
        },
      });
    },
  );

  it('leaves out plugins that are off', async () => {
    await install(harness, 'hello', false);
    await install(harness, 'greeter', false);
    try {
      expect(await pluginUI(harness, cookieOf('member'))).toEqual({
        status: 200,
        body: { plugins: [] },
      });
    } finally {
      await install(harness, 'hello', true);
      await install(harness, 'greeter', true);
    }
  });

  it('is refused to a request with no session', async () => {
    const answer = await fetch(`${harness.url}/api/v1/plugin-ui`);

    expect(answer.status).toBe(401);
  });
});

describe('the plugin UI of plugins held off', () => {
  const folder = TestPluginsFolder.make();
  let harness: UIHarness;

  beforeAll(async () => {
    // Hello doesn't fit this PaperStack, Auto-tag's folder is gone, and Greeter (not official)
    // doesn't fit either: all are held off.
    await addGreeter(folder, 'hello', { paperstack: '>=99', ui }, uiFiles);
    await addGreeter(folder, 'greeter', { paperstack: '>=99', ui }, uiFiles);
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
    await install(harness, 'hello', true);
    await install(harness, 'auto-tag', true);
    await install(harness, 'greeter', true);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('leaves them out', async () => {
    expect(await pluginUI(harness, harness.cookie)).toEqual({
      status: 200,
      body: { plugins: [] },
    });
  });
});

describe('the plugin UI of the Hello example', () => {
  const folder = TestPluginsFolder.make();
  let harness: UIHarness;

  beforeAll(async () => {
    await folder.addHello();
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
    await install(harness, 'hello', true);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('offers its hello call as the toolbar button "Say hello"', async () => {
    expect(await pluginUI(harness, harness.cookie)).toMatchObject({
      status: 200,
      body: {
        plugins: [
          {
            name: 'hello',
            file: null,
            css: null,
            toolbar: [{ label: 'Say hello', icon: 'hand', call: 'hello', kind: 'read' }],
            actions: [],
            sections: [],
          },
        ],
      },
    });
  });
});

describe('the plugin UI of the Auto-tag example', () => {
  const folder = TestPluginsFolder.make();
  let harness: UIHarness;

  beforeAll(async () => {
    await folder.addAutoTag();
    // A renamed copy is not the official one (only the name "auto-tag" is): its screens show
    // sandboxed.
    await folder.addAutoTag('auto-tag-sandboxed');
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
    await install(harness, 'auto-tag', true);
    await install(harness, 'auto-tag-sandboxed', true);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('offers its "Auto-tag" section, drawn from its built UI file, to a Viewer too', async () => {
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      name: 'A viewer',
      email: 'viewer@example.com',
    });

    expect(await pluginUI(harness, await signIn(harness.url, viewer))).toMatchObject({
      status: 200,
      body: {
        plugins: [
          {
            name: 'auto-tag',
            file: expect.stringMatching(
              /^\/api\/v1\/plugins\/auto-tag\/ui\/[0-9a-f]+\.js$/u,
            ) as unknown,
            toolbar: [],
            actions: [],
            sections: [{ key: 'reason', title: 'Auto-tag', call: 'reason', kind: 'read' }],
          },
          expect.objectContaining({ name: 'auto-tag-sandboxed' }),
        ],
      },
    });
  });

  it('lists the same tab, fact, list action and row-menu entries for its renamed copy, whose tab shows sandboxed', async () => {
    const { body } = await pluginUI(harness, harness.cookie);
    const [official, copy] = (body as { plugins: Record<string, unknown>[] }).plugins;
    const points = ({ tabs, facts, listActions, rowMenu }: Record<string, unknown> = {}) => ({
      tabs,
      facts,
      listActions,
      rowMenu,
    });

    expect(points(official)).toEqual({
      tabs: [{ key: 'history', title: 'Auto-tag history', call: 'history', kind: 'read' }],
      facts: [{ key: 'tagged', label: 'Auto-tagged', call: 'facts', kind: 'read' }],
      listActions: [
        {
          key: 'retag-many',
          label: 'Re-tag',
          icon: 'wand-sparkles',
          job: 'tag-existing',
          needs: 'documents.edit',
          confirm: null,
        },
      ],
      rowMenu: [
        {
          key: 'retag-row',
          label: 'Re-tag',
          icon: 'wand-sparkles',
          call: 'retag',
          kind: 'change',
          confirm: null,
        },
      ],
    });
    expect(points(copy)).toEqual(points(official));
    // Its tab is drawn by its frame page, never from a UI file in our page.
    expect(copy).toMatchObject({
      name: 'auto-tag-sandboxed',
      file: null,
      frame: expect.stringMatching(
        /^\/api\/v1\/plugins\/auto-tag-sandboxed\/ui\/[0-9a-f]{64}\/frame$/u,
      ) as unknown,
    });
  });

  it('offers Re-tag as its toolbar button and its actions-menu item to a Member, with no question', async () => {
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'A member',
      email: 'member@example.com',
    });
    const retag = {
      label: 'Re-tag',
      icon: 'wand-sparkles',
      call: 'retag',
      kind: 'change',
      confirm: null,
    };

    expect(await pluginUI(harness, await signIn(harness.url, member))).toMatchObject({
      status: 200,
      body: {
        plugins: [
          {
            name: 'auto-tag',
            toolbar: [{ key: 'retag', ...retag }],
            actions: [{ key: 'retag-menu', ...retag }],
          },
          expect.objectContaining({ name: 'auto-tag-sandboxed' }),
        ],
      },
    });
  });
});
