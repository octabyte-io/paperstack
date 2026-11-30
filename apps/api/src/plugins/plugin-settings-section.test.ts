import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addGreeter } from '../testing/call-plugins.js';
import {
  addExtensionPointsCheck,
  extensionPointsCheck,
} from '../testing/extension-points-plugin.js';
import { callApi } from '../testing/folder-access.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// A plugin's settings section (ADR 0109), as the admin-only plugin read names it: the web app
// learns it from there, never from `plugin-ui`. Its UI file addresses come only for an official
// plugin, whose section shows natively, and its frame page address only for one that isn't, whose
// section shows in a sandboxed frame; the settings calls it may run are named with it.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Saves plugin `name` installed (and off) in the harness owner's organization. */
const install = (harness: Harness, name: string) =>
  harness.sql(
    `insert into installed_plugins (organization_id, name, version, enabled, installed_by)
     values ($1, $2, '1.0.0', false, $3)`,
    [harness.owner.organizationId, name, harness.owner.userId],
  );

/** The settings section the plugin read of `name` names, which must be a 200. */
async function sectionOf(harness: Harness, name: string): Promise<unknown> {
  const answer = await callApi(harness.url, harness.cookie, 'GET', `/api/v1/plugins/${name}`);
  expect(answer.status).toBe(200);
  return (JSON.parse(answer.text) as { settingsSection: unknown }).settingsSection;
}

/** The extension points check's settings section, as the read names it. */
const rules = {
  key: 'rules',
  title: 'Extension points check',
  call: 'rules',
  settingsCalls: ['rules', 'clear'],
};

describe('a plugin’s settings section in the plugin read', () => {
  const folder = TestPluginsFolder.make();
  let harness: Harness;

  beforeAll(async () => {
    // The check itself is not official; the same plugin under the name Hello is (the folder holds
    // the very copy PaperStack was built with), so its section shows natively.
    await addExtensionPointsCheck(folder);
    await addExtensionPointsCheck(folder, 'hello', { displayName: 'Hello' });
    await addGreeter(folder, 'greeter');
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      builtPlugins: folder.path,
    });
    await install(harness, 'hello');
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('names an official plugin’s section with its settings calls and UI file address', async () => {
    expect(await sectionOf(harness, 'hello')).toEqual({
      ...rules,
      file: expect.stringMatching(/^\/api\/v1\/plugins\/hello\/ui\/[0-9a-f]+\.js$/u) as unknown,
      css: null,
      frame: null,
    });
  });

  it('names a plugin that isn’t official’s section with its frame page address, no UI file address', async () => {
    expect(await sectionOf(harness, extensionPointsCheck)).toEqual({
      ...rules,
      file: null,
      css: null,
      frame: expect.stringMatching(
        new RegExp(`^/api/v1/plugins/${extensionPointsCheck}/ui/[0-9a-f]{64}/frame$`, 'u'),
      ) as unknown,
    });
  });

  it('names no section for a plugin without one', async () => {
    expect(await sectionOf(harness, 'greeter')).toBeNull();
  });

  it('names the section in the plugins list too', async () => {
    const answer = await callApi(harness.url, harness.cookie, 'GET', '/api/v1/plugins');
    const { plugins } = JSON.parse(answer.text) as {
      plugins: { name: string; settingsSection: unknown }[];
    };
    expect(plugins.find(({ name }) => name === 'hello')?.settingsSection).toEqual(
      expect.objectContaining(rules),
    );
  });

  it('names no section for an installed plugin whose folder is missing', async () => {
    await install(harness, 'gone');
    expect(await sectionOf(harness, 'gone')).toBeNull();
  });
});
