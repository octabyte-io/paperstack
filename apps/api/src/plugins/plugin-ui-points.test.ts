import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addGreeter } from '../testing/call-plugins.js';
import { callApi } from '../testing/folder-access.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// The five extension points of ADR 0107 in a plugin folder's manifest: a manifest that
// breaks their rules makes the plugin "Can't be read" on Settings → Plugins with the problem named,
// and it can't be installed; one within the rules is offered as any other plugin.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const settingsCalls = [
  { key: 'greet', label: 'Greet', kind: 'read' },
  { key: 'stamp', label: 'Stamp', kind: 'change' },
  { key: 'rules', label: 'Rules', kind: 'read', where: 'settings' },
];
const jobs = [{ key: 'greet-all', label: 'Greet them' }];
const rowItem = { key: 'greet-row', label: 'Greet', icon: 'hand', call: 'greet' };

/** A ui block using all five points within their caps. */
const allFive = {
  file: 'dist/ui.js',
  tabs: [{ key: 'greetings', title: 'Greetings', call: 'greet' }],
  facts: [{ key: 'greeted', label: 'Greeted', call: 'greet' }],
  listActions: [{ key: 'greet-many', label: 'Greet', icon: 'hand', job: 'greet-all' }],
  rowMenu: [rowItem],
  settingsSections: [{ key: 'rules', title: 'Greeter', call: 'rules' }],
};

/** Adds a Greeter named `name` with `ui`, its jobs, calls and UI file. */
const addWithUI = (folder: TestPluginsFolder, name: string, ui: unknown) =>
  addGreeter(
    folder,
    name,
    { displayName: 'Greeter', calls: settingsCalls, jobs, ui },
    { 'dist/ui.js': 'export default {};\n' },
  );

describe('the five ADR 0107 extension points in a plugin folder', () => {
  const folder = TestPluginsFolder.make();
  let harness: Harness;

  /** The plugin list as the owner gets it on Settings → Plugins. */
  async function list() {
    const answer = await callApi(harness.url, harness.cookie, 'GET', '/api/v1/plugins');
    return JSON.parse(answer.text) as {
      plugins: { name: string; state: string }[];
      unreadable: { folder: string; problems: string[] }[];
    };
  }

  beforeAll(async () => {
    await addWithUI(folder, 'greeter', allFive);
    await addWithUI(folder, 'crowded', {
      rowMenu: Array.from({ length: 4 }, (_, index) => ({
        ...rowItem,
        key: `row-${String(index)}`,
      })),
    });
    await addWithUI(folder, 'jobless', {
      listActions: [{ key: 'greet-many', label: 'Greet', icon: 'hand', job: 'greet-everyone' }],
    });
    await addWithUI(folder, 'mixed-up', {
      file: 'dist/ui.js',
      facts: [{ key: 'greeted', label: 'Greeted', call: 'stamp' }],
      settingsSections: [{ key: 'rules', title: 'Greeter', call: 'greet' }],
    });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('offers a plugin using all five points within their caps', async () => {
    const { plugins } = await list();

    expect(plugins.find(({ name }) => name === 'greeter')).toMatchObject({ state: 'available' });
  });

  it.each([
    ['crowded', ['Greeter asks for 4 row-menu items; at most 3 are allowed']],
    [
      'jobless',
      [
        '"ui" listActions `greet-many`: "job" names "greet-everyone", which is not one of the plugin’s jobs',
      ],
    ],
    [
      'mixed-up',
      [
        '"ui" facts `greeted`: a fact line may only name a read call, and "stamp" is a change call',
        '"ui" settingsSections `rules`: a settings section may only name a settings call, and "greet" is a document call',
      ],
    ],
  ])(
    'shows %s as "Can’t be read" with its problems, and won’t install it',
    async (name, problems) => {
      const { unreadable } = await list();
      const install = await callApi(
        harness.url,
        harness.cookie,
        'POST',
        `/api/v1/plugins/${name}/install`,
      );

      expect(unreadable).toContainEqual({ folder: name, problems });
      expect(install.status).toBe(404);
    },
  );
});
