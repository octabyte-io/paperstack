import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { readAuditLog } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import {
  deletePlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import {
  addSettingsCheck,
  saveSettings,
  secretsOf,
  settingsOf,
  valuesOf,
} from '../testing/settings-check-plugin.js';
import { addPerson, signIn } from '../testing/users.js';

describe('who may read and save a plugin’s settings, and when', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  beforeAll(async () => {
    await addSettingsCheck(folder);
    stack = await startPluginStack({ folder });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  it('answers 404 for a plugin that is only available, or installed only in another organization', async () => {
    const other = await addOtherOrganization(stack.databaseUrl);
    await stack.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by)
       values ($1, 'settings-check', '1.0.0', $2)`,
      [other.organizationId, other.userId],
    );

    for (const answer of [
      await settingsOf(stack.url, stack.cookie),
      await saveSettings(stack.url, stack.cookie, { greeting: 'Hi' }),
    ]) {
      expect(answer).toMatchObject({ status: 404, body: { code: 'plugin_not_found' } });
    }
  });

  it('lets only the Owner and Admins in: Members and Viewers are refused', async () => {
    expect((await post('settings-check/install')).status).toBe(200);
    const admin = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'admin', {
      email: 'sara@example.com',
    });
    const adminCookie = await signIn(stack.url, admin);

    expect((await saveSettings(stack.url, adminCookie, { greeting: 'Hi' })).status).toBe(200);
    for (const role of ['member', 'viewer'] as const) {
      const person = await addPerson(stack.databaseUrl, stack.owner.organizationId, role, {
        email: `${role}@example.com`,
      });
      const cookie = await signIn(stack.url, person);
      for (const answer of [
        await settingsOf(stack.url, cookie),
        await saveSettings(stack.url, cookie, { greeting: 'Hey' }),
      ]) {
        expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
      }
    }
  });

  it('refuses an access token, even one holding every scope', async () => {
    const { token } = await addAccessToken(stack.databaseUrl, stack.owner.membershipId);

    for (const answer of [
      await settingsOf(stack.url, '', bearer(token)),
      await saveSettings(stack.url, '', { greeting: 'Hey' }, bearer(token)),
    ]) {
      expect(answer).toMatchObject({ status: 403, body: { code: 'not_for_access_tokens' } });
    }
    expect(valuesOf((await settingsOf(stack.url, stack.cookie)).body)).toMatchObject({
      greeting: 'Hi',
    });
  });

  it('keeps the values while the plugin is turned on and off', async () => {
    // Its required settings first: it can't be turned on while they are empty.
    expect(
      (await saveSettings(stack.url, stack.cookie, { signature: 'Ann', apiKey: 'key-1' })).status,
    ).toBe(200);
    expect((await post('settings-check/enable', { approvedScopes: [] })).status).toBe(200);
    expect((await post('settings-check/disable')).status).toBe(200);

    expect(valuesOf((await settingsOf(stack.url, stack.cookie)).body)).toMatchObject({
      greeting: 'Hi',
      signature: 'Ann',
    });
    expect(secretsOf((await settingsOf(stack.url, stack.cookie)).body)).toMatchObject({
      apiKey: { state: 'set' },
    });
  });

  it('deletes the values and secrets on uninstall, writing no settings entry, so a reinstall starts from the defaults', async () => {
    const changes = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.settings_changed');

    expect((await deletePlugin(stack.url, stack.cookie, 'settings-check')).status).toBe(204);
    expect(await stack.sql('select key from plugin_settings')).toEqual([]);
    expect(await stack.sql('select key from plugin_secrets')).toEqual([]);
    expect(await readAuditLog(stack.url, stack.cookie, 'activity=plugin.settings_changed')).toEqual(
      changes,
    );
    expect((await post('settings-check/install')).status).toBe(200);
    expect(
      Object.values(valuesOf((await settingsOf(stack.url, stack.cookie)).body)).every(
        (value) => value === null,
      ),
    ).toBe(true);
    expect(
      Object.values(secretsOf((await settingsOf(stack.url, stack.cookie)).body)).every(
        (secret) => (secret as { state: string }).state === 'notSet',
      ),
    ).toBe(true);
  });
});

describe('a plugin’s settings while it is held off', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  beforeAll(async () => {
    await addSettingsCheck(folder);
    stack = await startPluginStack({ folder });
    expect((await postPlugin(stack.url, stack.cookie, 'settings-check/install')).status).toBe(200);
    expect((await saveSettings(stack.url, stack.cookie, { greeting: 'Hi' })).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('reads, but refuses saves, while the plugin doesn’t fit this PaperStack', async () => {
    await addSettingsCheck(folder, { paperstack: '>=99.0.0' });
    stack = await stack.restart();

    expect(valuesOf((await settingsOf(stack.url, stack.cookie)).body)).toMatchObject({
      greeting: 'Hi',
    });
    expect(await saveSettings(stack.url, stack.cookie, { greeting: 'Hey' })).toMatchObject({
      status: 409,
      body: { code: 'plugin_doesnt_fit' },
    });
  });

  it('reads, with no settings list to answer, but refuses saves, while its folder is missing', async () => {
    await folder.remove('settings-check');
    stack = await stack.restart();

    expect(await settingsOf(stack.url, stack.cookie)).toEqual({
      status: 200,
      body: { missingRequired: [], settings: [] },
    });
    expect(await saveSettings(stack.url, stack.cookie, { greeting: 'Hey' })).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_held_off',
        detail:
          'Settings check’s folder is missing or can’t be read, so its settings can’t be saved.',
      },
    });
  });

  it('keeps the saved values for when its folder is back', async () => {
    await addSettingsCheck(folder);
    stack = await stack.restart();

    expect(valuesOf((await settingsOf(stack.url, stack.cookie)).body)).toMatchObject({
      greeting: 'Hi',
    });
  });
});
