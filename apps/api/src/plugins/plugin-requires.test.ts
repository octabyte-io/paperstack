import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import { postPlugin, startPluginStack, type PluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

/** A tiny plugin named `name` needing each of `requires`, with its own display name. */
const needing = (name: string, requires: Record<string, string>, displayName?: string) =>
  testManifest(name, { requires, ...(displayName === undefined ? {} : { displayName }) });

describe('plugins that need other plugins, read from the plugins folder at start-up', () => {
  const folder = TestPluginsFolder.make();
  const apiLog = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    // A two-plugin loop and a three-plugin loop.
    await folder.add('report', { manifest: needing('report', { filer: '>=1.0.0' }) });
    await folder.add('filer', { manifest: needing('filer', { report: '^1.0.0' }) });
    await folder.add('loop-a', { manifest: needing('loop-a', { 'loop-b': '*' }) });
    await folder.add('loop-b', { manifest: needing('loop-b', { 'loop-c': '*' }) });
    await folder.add('loop-c', { manifest: needing('loop-c', { 'loop-a': '*' }) });
    // Outside the loops: one needing a loop member, one needing what isn't in the folder, one
    // needing another readable plugin.
    await folder.add('outside', { manifest: needing('outside', { report: '>=1.0.0' }) });
    await folder.add('lonely', {
      manifest: needing('lonely', { 'not-here': '>=2.0.0-beta.1', gone: '1.x || 2.x' }),
    });
    await folder.add('gone', { manifest: testManifest('gone', { displayName: 'Gone away' }) });
    await folder.add('stamp', { manifest: testManifest('stamp', { displayName: 'Stamp it' }) });
    await folder.add('seal', { manifest: testManifest('seal') });
    await folder.add('user', {
      manifest: needing('user', { seal: '>=1.0.0 <2.0.0', stamp: '^1.0.0' }, 'Uses things'),
    });
    stack = await startPluginStack({ folder, apiLogger: apiLog });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  async function get(path: string) {
    const response = await fetch(`${stack.url}/api/v1/plugins${path}`, {
      headers: { cookie: stack.cookie },
    });
    return (await response.json()) as Record<string, unknown> & {
      plugins: Record<string, unknown>[];
      unreadable: { folder: string; problems: string[] }[];
    };
  }

  async function restart(): Promise<void> {
    stack = await stack.restart();
  }

  it('marks every plugin in a loop “Can’t be read”, with one problem naming the loop', async () => {
    const { unreadable } = await get('');

    expect(unreadable).toEqual([
      { folder: 'filer', problems: ['Needs itself through filer → report → filer'] },
      { folder: 'loop-a', problems: ['Needs itself through loop-a → loop-b → loop-c → loop-a'] },
      { folder: 'loop-b', problems: ['Needs itself through loop-b → loop-c → loop-a → loop-b'] },
      { folder: 'loop-c', problems: ['Needs itself through loop-c → loop-a → loop-b → loop-c'] },
      { folder: 'report', problems: ['Needs itself through report → filer → report'] },
    ]);
    expect(apiLog.at('warn')).toEqual(
      expect.arrayContaining([
        'The plugin folder report can’t be read: Needs itself through report → filer → report',
      ]),
    );
  });

  it('leaves the plugins outside a loop readable, even one needing a loop member', async () => {
    const { plugins } = await get('');

    expect(plugins.map((plugin) => plugin.name)).toEqual([
      'gone',
      'lonely',
      'outside',
      'seal',
      'stamp',
      'user',
    ]);
    expect(plugins.every((plugin) => plugin.state === 'available')).toBe(true);
  });

  it('answers each needed plugin with its display name and its range as the manifest writes it', async () => {
    expect(await get('/user')).toMatchObject({
      displayName: 'Uses things',
      requires: [
        { name: 'seal', displayName: 'Seal', range: '>=1.0.0 <2.0.0' },
        { name: 'stamp', displayName: 'Stamp it', range: '^1.0.0' },
      ],
    });
    expect((await get('')).plugins.find((plugin) => plugin.name === 'seal')).toMatchObject({
      requires: [],
    });
  });

  it('lists and installs a plugin whose needed plugin isn’t in the folder, naming it by its fixed name', async () => {
    expect(await get('/lonely')).toMatchObject({
      state: 'available',
      problems: [],
      requires: [
        { name: 'not-here', displayName: 'not-here', range: '>=2.0.0-beta.1' },
        { name: 'gone', displayName: 'Gone away', range: '1.x || 2.x' },
      ],
    });

    expect((await post('lonely/install')).status).toBe(200);
    expect(await get('/lonely')).toMatchObject({ state: 'installed' });
  });

  it('names a needed plugin whose folder went by the display name an entry last gave it, in its organization only', async () => {
    expect((await post('gone/install')).status).toBe(200);
    await folder.remove('gone');
    // Another organization named it otherwise, later.
    const { organizationId } = await addOtherOrganization(stack.databaseUrl);
    await stack.sql(
      `insert into audit_entries (organization_id, happened_at, activity, doer_kind, subject_kind, subject_id, subject_name)
       values ($1, now() + interval '1 hour', 'plugin.installed', 'system', 'plugin', 'gone', 'Other name')`,
      [organizationId],
    );

    await restart();

    expect(await get('/gone')).toMatchObject({ state: 'missing', requires: [] });
    expect((await get('/lonely')).requires).toEqual([
      { name: 'not-here', displayName: 'not-here', range: '>=2.0.0-beta.1' },
      { name: 'gone', displayName: 'Gone away', range: '1.x || 2.x' },
    ]);
  });

  it('holds off a plugin that is on as “Can’t be read” once a restart brings it into a loop, and answers no needs for it', async () => {
    expect((await post('stamp/install')).status).toBe(200);
    expect((await post('stamp/enable', { approvedScopes: [] })).status).toBe(200);
    await folder.add('stamp', {
      manifest: needing('stamp', { seal: '*' }, 'Stamp it'),
    });
    await folder.add('seal', { manifest: needing('seal', { stamp: '*' }) });

    await restart();

    expect(await get('/stamp')).toMatchObject({
      state: 'cant_be_read',
      installed: { enabled: true },
      problems: ['Needs itself through stamp → seal → stamp'],
      requires: [],
    });
    // The plugin needing both is outside the loop, so still readable.
    expect(await get('/user')).toMatchObject({ state: 'available' });
  });
});
