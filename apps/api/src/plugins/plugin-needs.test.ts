import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import {
  callPlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';

// Unmet needs over HTTP: worked out live for the caller's organization, answered on every plugin,
// and refusing a turn-on (`409 plugin_needs_plugins`) before anything else is asked or written.

/** A required setting that is never filled in here, so a plugin with it is "Needs settings". */
const apiKey = { key: 'apiKey', type: 'secret', label: 'API key', required: true };

describe('plugins whose needed plugins aren’t running', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let other: { organizationId: string; userId: string };

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const get = async (name: string) => (await callPlugin(stack.url, stack.cookie, 'GET', name)).body;
  const enable = (name: string, approvedScopes: string[] = []) =>
    post(`${name}/enable`, { approvedScopes });

  /** Saves plugin `name` installed in the other organization, on or off. */
  const installElsewhere = (name: string, version: string, enabled: boolean) =>
    stack.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by, enabled, approved_scopes)
       values ($1, $2, $3, $4, $5, '{documents:read}')`,
      [other.organizationId, name, version, other.userId, enabled],
    );

  /** Switches installed plugin `name` on in Acme straight in the database, approving nothing new. */
  const switchOn = (name: string) =>
    stack.sql(
      `update installed_plugins set enabled = true
       where name = $1 and organization_id = $2`,
      [name, stack.owner.organizationId],
    );

  /** What is saved and written in the whole database, to see that a refusal wrote nothing. */
  const everything = async () => ({
    plugins: await stack.sql(
      'select organization_id, name, enabled, approved_scopes, switched_at from installed_plugins order by organization_id, name',
    ),
    entries: await stack.sql('select id from audit_entries order by id'),
    events: await stack.sql('select id from events order by id'),
  });

  beforeAll(async () => {
    // Needy needs five plugins, each unmet in its own way, and has a scope and a setting to ask for.
    await folder.add('needy', {
      manifest: testManifest('needy', {
        scopes: ['documents:read'],
        settings: [apiKey],
        requires: {
          'gone-away': '*',
          uninstalled: '>=1.0.0',
          ocr: '>=1.2.0',
          stuck: '*',
          old: '>=2.0.0',
        },
      }),
    });
    await folder.add('uninstalled', { manifest: testManifest('uninstalled') });
    await folder.add('ocr', {
      manifest: testManifest('ocr', { version: '1.2.0', displayName: 'OCR' }),
    });
    await folder.add('stuck', { manifest: testManifest('stuck', { settings: [apiKey] }) });
    await folder.add('old', { manifest: testManifest('old') });
    // A chain: Top needs Middle, which is on but needs Base, which is off.
    await folder.add('top', { manifest: testManifest('top', { requires: { middle: '^1.0.0' } }) });
    await folder.add('middle', { manifest: testManifest('middle', { requires: { base: '*' } }) });
    await folder.add('base', { manifest: testManifest('base') });
    // Asker is on, running on its old approval while it asks for a new scope ("Needs approval").
    await folder.add('asker', { manifest: testManifest('asker', { scopes: ['documents:read'] }) });
    await folder.add('relier', {
      manifest: testManifest('relier', { requires: { asker: '1.x', ocr: '>=1.2.0' } }),
    });
    // Waiter is never installed: its needs are answered all the same.
    await folder.add('waiter', {
      manifest: testManifest('waiter', { requires: { ocr: '>=1.2.0' } }),
    });
    stack = await startPluginStack({ folder });
    other = await addOtherOrganization(stack.databaseUrl);

    for (const name of [
      'needy',
      'ocr',
      'stuck',
      'old',
      'top',
      'middle',
      'base',
      'asker',
      'relier',
    ]) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    expect((await enable('old')).status).toBe(200);
    await switchOn('stuck');
    await switchOn('middle');
    await switchOn('asker');
    // In the other organization every needed plugin is there and on, and Base is on.
    for (const name of ['uninstalled', 'ocr', 'stuck', 'old', 'base', 'needy']) {
      await installElsewhere(name, name === 'ocr' ? '1.2.0' : '1.0.0', true);
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  const needyNeeds = [
    {
      name: 'gone-away',
      displayName: 'gone-away',
      range: '*',
      problem: 'missing',
      version: '',
      why: 'it isn’t in the plugins folder',
    },
    {
      name: 'uninstalled',
      displayName: 'Uninstalled',
      range: '>=1.0.0',
      problem: 'not_installed',
      version: '1.0.0',
      why: 'it isn’t installed',
    },
    {
      name: 'ocr',
      displayName: 'OCR',
      range: '>=1.2.0',
      problem: 'off',
      version: '1.2.0',
      why: 'it is off',
    },
    {
      name: 'stuck',
      displayName: 'Stuck',
      range: '*',
      problem: 'held_off',
      version: '1.0.0',
      why: 'it is held off',
    },
    {
      name: 'old',
      displayName: 'Old',
      range: '>=2.0.0',
      problem: 'wrong_version',
      version: '1.0.0',
      why: '1.0.0 is here',
    },
  ];

  it('refuses to turn on a plugin with unmet needs, naming every one and why, before its settings and its approval', async () => {
    const before = await everything();

    const answer = await enable('needy');

    expect(answer).toEqual({
      status: 409,
      body: expect.objectContaining({
        code: 'plugin_needs_plugins',
        detail:
          'Needy can’t be turned on until it has gone-away * (it isn’t in the plugins folder), Uninstalled >=1.0.0 (it isn’t installed), OCR >=1.2.0 (it is off), Stuck * (it is held off) and Old >=2.0.0 (1.0.0 is here).',
        needs: needyNeeds,
      }) as unknown,
    });
    expect(await everything()).toEqual(before);
  });

  it('answers the unmet needs of installed and available plugins, for the caller’s organization only', async () => {
    expect(await get('needy')).toMatchObject({ state: 'installed', unmetNeeds: needyNeeds });
    expect(await get('waiter')).toMatchObject({
      state: 'available',
      installed: null,
      unmetNeeds: [
        { name: 'ocr', displayName: 'OCR', range: '>=1.2.0', problem: 'off', version: '1.2.0' },
      ],
    });
    expect(await get('ocr')).toMatchObject({ unmetNeeds: [] });
  });

  it('answers which installed plugins of the organization need a plugin, with their switch', async () => {
    expect(await get('ocr')).toMatchObject({
      neededBy: [
        { name: 'needy', displayName: 'Needy', enabled: false },
        { name: 'relier', displayName: 'Relier', enabled: false },
      ],
    });
    // Needed by plugins installed in the other organization only: none here.
    expect(await get('uninstalled')).toMatchObject({
      neededBy: [{ name: 'needy', displayName: 'Needy', enabled: false }],
    });
    expect(await get('waiter')).toMatchObject({ neededBy: [] });

    const { plugins } = (await callPlugin(stack.url, stack.cookie, 'GET', '')).body as {
      plugins: { name: string; neededBy: unknown; unmetNeeds: unknown }[];
    };
    expect(plugins.find(({ name }) => name === 'middle')).toMatchObject({
      neededBy: [{ name: 'top', displayName: 'Top', enabled: false }],
      unmetNeeds: [
        { name: 'base', displayName: 'Base', range: '*', problem: 'off', version: '1.0.0' },
      ],
    });
    expect(plugins.find(({ name }) => name === 'needy')).toMatchObject({ unmetNeeds: needyNeeds });
  });

  it('counts a needed plugin held off by a need of its own as held off, down a chain', async () => {
    expect(await enable('top')).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_needs_plugins',
        detail: 'Top can’t be turned on until it has Middle ^1.0.0 (it is held off).',
        needs: [
          {
            name: 'middle',
            displayName: 'Middle',
            range: '^1.0.0',
            problem: 'held_off',
            version: '1.0.0',
          },
        ],
      },
    });
  });

  it('turns a plugin on as before once every need is met, a needed plugin waiting on “Needs approval” counting as met', async () => {
    expect((await enable('ocr')).status).toBe(200);
    expect(await get('relier')).toMatchObject({ unmetNeeds: [] });

    expect(await enable('relier')).toMatchObject({
      status: 200,
      body: { state: 'enabled', runs: true, unmetNeeds: [], installed: { enabled: true } },
    });
    expect(await get('ocr')).toMatchObject({
      neededBy: [
        { name: 'needy', displayName: 'Needy', enabled: false },
        { name: 'relier', displayName: 'Relier', enabled: true },
      ],
    });
  });

  it('answers the needs of a plugin whose folder is gone, and of those needing it', async () => {
    await folder.remove('base');
    stack = await stack.restart();

    expect(await get('base')).toMatchObject({
      state: 'missing',
      runs: false,
      unmetNeeds: [],
      neededBy: [{ name: 'middle', displayName: 'Middle', enabled: true }],
    });
    expect(await get('middle')).toMatchObject({
      state: 'enabled',
      runs: false,
      unmetNeeds: [
        { name: 'base', displayName: 'Base', range: '*', problem: 'missing', version: '' },
      ],
    });
  });
});
