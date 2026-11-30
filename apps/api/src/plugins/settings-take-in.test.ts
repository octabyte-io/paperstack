import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readEntriesWithEvents } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import { postPlugin, startPluginStack, type PluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import {
  addSettingsCheck,
  saveSettings,
  secretsOf,
  settingsOf,
  valuesOf,
} from '../testing/settings-check-plugin.js';

// A new plugin version's settings list, taken in at api start: saved values that still fit are
// kept, the rest are deleted for good, recorded once per organization by System.

/** The first version's settings: one of each kind, some to be changed by the next version. */
const firstSettings = [
  { key: 'greeting', type: 'text', label: 'Greeting', maxLength: 20 },
  { key: 'signature', type: 'text', label: 'Signature', required: true },
  { key: 'pages', type: 'number', label: 'Pages', required: true, default: 20 },
  { key: 'ratio', type: 'number', label: 'Ratio' },
  { key: 'loud', type: 'toggle', label: 'Loud' },
  {
    key: 'language',
    type: 'select',
    label: 'Language',
    default: 'en',
    options: [
      { value: 'en', label: 'English' },
      { value: 'de', label: 'German' },
    ],
  },
  { key: 'motto', type: 'text', label: 'Motto' },
  { key: 'apiKey', type: 'secret', label: 'API key', required: true },
  { key: 'webhookToken', type: 'secret', label: 'Webhook token' },
];

/**
 * The next version's: a tighter greeting, a new default for pages, ratio retyped to text (a
 * number no longer fits), loud removed, language retyped to text (its value still fits), motto
 * made a secret, the API key made plain text, and a new required region with no default.
 */
const nextSettings = [
  { key: 'greeting', type: 'text', label: 'Greeting', maxLength: 4 },
  { key: 'signature', type: 'text', label: 'Signature', required: true },
  { key: 'pages', type: 'number', label: 'Pages', required: true, default: 30 },
  { key: 'ratio', type: 'text', label: 'Ratio' },
  { key: 'language', type: 'text', label: 'Language', default: 'en' },
  { key: 'motto', type: 'secret', label: 'Motto' },
  { key: 'apiKey', type: 'text', label: 'API key' },
  { key: 'webhookToken', type: 'secret', label: 'Webhook token' },
  { key: 'region', type: 'text', label: 'Region', required: true },
];

describe('a new plugin version’s settings, taken in at api start', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let otherOrganizationId: string;

  beforeAll(async () => {
    await addSettingsCheck(folder, { version: '1.0.0', settings: firstSettings });
    stack = await startPluginStack({ folder });
    expect((await post('settings-check/install')).status).toBe(200);
    const saved = await saveSettings(stack.url, stack.cookie, {
      greeting: 'Howdy',
      signature: 'Sara',
      ratio: 0.5,
      loud: true,
      language: 'de',
      motto: 'Carpe diem',
      apiKey: 'sk-live-1234',
      webhookToken: 'whk-5678',
    });
    expect(saved.status).toBe(200);
    expect((await post('settings-check/enable', { approvedScopes: [] })).status).toBe(200);
    // Installed in another organization too, with only a value that still fits saved there.
    const other = await addOtherOrganization(stack.databaseUrl);
    otherOrganizationId = other.organizationId;
    await stack.sql(
      `with installed as (
         insert into installed_plugins (organization_id, name, version, installed_by)
         values ($1, 'settings-check', '1.0.0', $2) returning id)
       insert into plugin_settings (installed_plugin_id, key, value)
       select id, 'language', '"de"'::jsonb from installed`,
      [other.organizationId, other.userId],
    );
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  const restart = async () => {
    stack = await stack.restart();
  };

  /** The stored rows of the plugin's settings and secrets, by organization: what is really kept. */
  async function storedKeys() {
    const rows = await stack.sql(
      `select i.organization_id, 'plain' as kind, s.key from plugin_settings s
         join installed_plugins i on i.id = s.installed_plugin_id
       union all
       select i.organization_id, 'secret', s.key from plugin_secrets s
         join installed_plugins i on i.id = s.installed_plugin_id
       order by 1, 2, 3`,
    );
    return rows.map(
      (row) => `${String(row.organization_id)} ${String(row.kind)} ${String(row.key)}`,
    );
  }

  /** Every entry System recorded for the plugin's settings, in any organization. */
  const systemSettingsEntries = () =>
    stack.sql(
      `select organization_id, details from audit_entries
       where activity = 'plugin.settings_changed' and doer_kind = 'system'`,
    );

  it('keeps the values that still fit, deletes the rest for good and lets a changed default reach untouched fields', async () => {
    await addSettingsCheck(folder, { version: '1.1.0', settings: nextSettings });

    await restart();

    const { status, body } = await settingsOf(stack.url, stack.cookie);
    expect(status).toBe(200);
    expect(valuesOf(body)).toEqual({
      greeting: null,
      signature: 'Sara',
      pages: null,
      ratio: null,
      language: 'de',
      apiKey: null,
      region: null,
    });
    expect(body.settings).toContainEqual(expect.objectContaining({ key: 'pages', default: 30 }));
    expect(secretsOf(body)).toMatchObject({
      motto: { state: 'notSet' },
      webhookToken: { state: 'set' },
    });
    const owner = stack.owner.organizationId;
    expect(await storedKeys()).toEqual(
      [
        `${owner} plain language`,
        `${owner} plain signature`,
        `${owner} secret webhookToken`,
        `${otherOrganizationId} plain language`,
      ].sort(),
    );
  });

  it('records one entry by System for the organization that lost values, plain ones to null and secrets cleared', async () => {
    const entries = await systemSettingsEntries();
    expect(entries).toEqual([
      {
        organization_id: stack.owner.organizationId,
        details: {
          greeting: { label: 'Greeting', from: 'Howdy', to: null },
          ratio: { label: 'Ratio', from: 0.5, to: null },
          loud: { label: 'loud', from: true, to: null },
          motto: { label: 'Motto', from: 'Carpe diem', to: null },
          apiKey: { label: 'API key', change: 'cleared' },
        },
      },
    ]);
    const read = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.settings_changed',
    );
    expect(read.find(({ doer }) => doer.kind === 'system')).toMatchObject({
      doer: { kind: 'system', userId: null },
      subject: { kind: 'plugin', id: 'settings-check', name: 'Settings check' },
      event: null,
    });
  });

  it('holds the plugin off as "Needs settings" for its new required setting, until it is saved', async () => {
    const plugin = async () =>
      (
        await fetch(`${stack.url}/api/v1/plugins/settings-check`, {
          headers: { cookie: stack.cookie },
        })
      ).json();

    expect(await plugin()).toMatchObject({
      version: '1.1.0',
      state: 'enabled',
      installed: { enabled: true, missingSettings: [{ key: 'region', label: 'Region' }] },
    });
    expect((await saveSettings(stack.url, stack.cookie, { region: 'EU' })).status).toBe(200);
    expect(await plugin()).toMatchObject({ installed: { missingSettings: [] } });
  });

  it('leaves saved settings untouched while the new version’s folder is missing or doesn’t fit', async () => {
    const before = await storedKeys();
    await addSettingsCheck(folder, { version: '1.2.0', settings: [], paperstack: '>=99' });

    await restart();

    expect(await storedKeys()).toEqual(before);
    await folder.remove('settings-check');

    await restart();

    expect(await storedKeys()).toEqual(before);
    expect(await systemSettingsEntries()).toHaveLength(1);
  });
});
