import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { postPlugin, startPluginStack, type PluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { addSettingsCheck, saveSettings, settingsOf } from '../testing/settings-check-plugin.js';

// "Needs settings" over HTTP: turning on a plugin with a required setting empty is refused, and
// an enabled plugin whose required secret can no longer be unlocked is held off until it is saved.

describe('a plugin that needs settings', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  beforeAll(async () => {
    await addSettingsCheck(folder, {
      jobs: [{ key: 'tidy', label: 'Tidy' }],
      commands: [{ key: 'tidy-up', label: 'Tidy up', description: 'Tidies up.', job: 'tidy' }],
    });
    stack = await startPluginStack({ folder });
    expect((await post('settings-check/install')).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const enable = () => post('settings-check/enable', { approvedScopes: [] });
  const entriesOf = async (activity: string) =>
    (await recordedEntries(stack.url, stack.cookie)).filter((entry) => entry.activity === activity);

  /** What the plugins list says of the settings check plugin. */
  async function listed() {
    const response = await fetch(`${stack.url}/api/v1/plugins`, {
      headers: { cookie: stack.cookie },
    });
    const { plugins } = (await response.json()) as {
      plugins: { name: string; state: string; installed: { missingSettings: unknown } | null }[];
    };
    const plugin = plugins.find(({ name }) => name === 'settings-check');
    if (!plugin?.installed) throw new Error('The settings check plugin is not listed as installed');
    return { state: plugin.state, missingSettings: plugin.installed.missingSettings };
  }

  /** Spoils the stored API key (a byte of its tag), so the secrets key no longer opens it. */
  const spoilApiKey = () =>
    stack.sql(
      `update plugin_secrets set value = overlay(value placing case when substr(value, length(value) - 4, 1) = 'A' then 'B' else 'A' end from length(value) - 4 for 1)
       where key = 'apiKey' and installed_plugin_id in (select id from installed_plugins where name = 'settings-check')`,
    );

  it('refuses turning it on while a required setting is empty, naming each one', async () => {
    const { status, body } = await enable();

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: 'plugin_needs_settings',
      settings: ['signature', 'apiKey'],
      detail: 'Fill in Signature and API key first.',
    });
    expect(await listed()).toMatchObject({
      state: 'installed',
      missingSettings: [
        { key: 'signature', label: 'Signature' },
        { key: 'apiKey', label: 'API key' },
      ],
    });
    expect(await entriesOf('plugin.enabled')).toHaveLength(0);

    await saveSettings(stack.url, stack.cookie, { signature: 'Sara' });
    expect((await enable()).body).toMatchObject({
      code: 'plugin_needs_settings',
      settings: ['apiKey'],
      detail: 'Fill in API key first.',
    });
  });

  it('turns it on once every required setting is filled in', async () => {
    await saveSettings(stack.url, stack.cookie, { apiKey: 'sk-live-1234' });

    expect((await enable()).status).toBe(200);
    expect(await listed()).toMatchObject({ state: 'enabled', missingSettings: [] });
  });

  it('holds it off while its required secret can’t be unlocked, until the secret is saved again', async () => {
    await spoilApiKey();

    expect(await listed()).toMatchObject({
      state: 'enabled',
      missingSettings: [{ key: 'apiKey', label: 'API key' }],
    });
    const command = await post('settings-check/commands/tidy-up/run');
    expect(command.status).toBe(409);
    expect(command.body).toMatchObject({ code: 'plugin_needs_settings', settings: ['apiKey'] });

    const saved = await saveSettings(stack.url, stack.cookie, { apiKey: 'sk-live-5678' });

    expect(saved.body.missingRequired).toEqual([]);
    // Back by itself, never turned on again.
    expect(await listed()).toMatchObject({ state: 'enabled', missingSettings: [] });
    expect(await entriesOf('plugin.enabled')).toHaveLength(1);
    expect((await settingsOf(stack.url, stack.cookie)).body.missingRequired).toEqual([]);
  });

  it('turns a held-off one off without running its clean-up step', async () => {
    await spoilApiKey();

    const { status, body } = await post('settings-check/disable');

    expect(status).toBe(200);
    expect(body).toMatchObject({ warning: null });
    const [entry] = await entriesOf('plugin.disabled');
    expect(entry?.details).toEqual({ version: '1.0.0', cleanUpFailed: false, heldOff: true });
  });
});
