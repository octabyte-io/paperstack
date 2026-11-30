import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import {
  deletePlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';

// Uninstalling a needed plugin over HTTP: refused `409 plugin_has_dependents` while any plugin
// installed in the caller's organization (on or off) needs it, after "turn it off first", writing
// nothing.

describe('uninstalling a plugin that installed plugins need', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let other: { organizationId: string; userId: string };

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const uninstall = (name: string) => deletePlugin(stack.url, stack.cookie, name);

  /** What is saved and written in the whole database, to see that a refusal wrote nothing. */
  const everything = async () => ({
    plugins: await stack.sql(
      'select organization_id, name, enabled, approved_scopes, switched_at from installed_plugins order by organization_id, name',
    ),
    entries: await stack.sql('select id from audit_entries order by id'),
    events: await stack.sql('select id from events order by id'),
  });

  beforeAll(async () => {
    await folder.add('ocr', {
      manifest: testManifest('ocr', { version: '1.2.0', displayName: 'OCR' }),
    });
    await folder.add('summaries', {
      manifest: testManifest('summaries', { requires: { ocr: '>=1.0.0' } }),
    });
    await folder.add('reader', {
      manifest: testManifest('reader', { displayName: 'AI', requires: { ocr: '*' } }),
    });
    // Lonely is needed only by Clinger, which is installed in the other organization alone.
    await folder.add('lonely', { manifest: testManifest('lonely') });
    await folder.add('clinger', {
      manifest: testManifest('clinger', { requires: { lonely: '*' } }),
    });
    stack = await startPluginStack({ folder });
    other = await addOtherOrganization(stack.databaseUrl);

    for (const name of ['ocr', 'summaries', 'reader', 'lonely']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    expect((await post('ocr/enable', { approvedScopes: [] })).status).toBe(200);
    for (const name of ['lonely', 'clinger']) {
      await stack.sql(
        `insert into installed_plugins (organization_id, name, version, installed_by, enabled, approved_scopes)
         values ($1, $2, '1.0.0', $3, true, '{}')`,
        [other.organizationId, name, other.userId],
      );
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('asks to turn a needed plugin off first, before naming the plugins that need it', async () => {
    expect(await uninstall('ocr')).toMatchObject({
      status: 409,
      body: { code: 'plugin_enabled', detail: 'OCR is on. Turn it off before uninstalling it.' },
    });
  });

  it('refuses to uninstall a plugin installed plugins need, on or off, naming every one and writing nothing', async () => {
    expect((await post('ocr/disable')).status).toBe(200);
    // Summaries is switched on straight in the database, so it is on and held off "Needs OCR".
    await stack.sql(
      `update installed_plugins set enabled = true where name = 'summaries' and organization_id = $1`,
      [stack.owner.organizationId],
    );
    const before = await everything();

    // Summaries is on (held off now), AI is off: both count.
    expect(await uninstall('ocr')).toEqual({
      status: 409,
      body: expect.objectContaining({
        code: 'plugin_has_dependents',
        detail:
          'OCR can’t be uninstalled while AI and Summaries, which need it, are installed. Uninstall them first.',
        dependents: [
          { name: 'reader', displayName: 'AI' },
          { name: 'summaries', displayName: 'Summaries' },
        ],
      }) as unknown,
    });
    expect(await everything()).toEqual(before);
  });

  it('names a single dependent left installed', async () => {
    expect((await uninstall('reader')).status).toBe(204);

    expect(await uninstall('ocr')).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_has_dependents',
        detail:
          'OCR can’t be uninstalled while Summaries, which needs it, is installed. Uninstall it first.',
        dependents: [{ name: 'summaries', displayName: 'Summaries' }],
      },
    });
  });

  it('uninstalls the needed plugin as before once its dependents are uninstalled', async () => {
    expect((await post('summaries/disable')).status).toBe(200);
    expect((await uninstall('summaries')).status).toBe(204);

    expect((await uninstall('ocr')).status).toBe(204);
  });

  it('isn’t held back by a dependent installed in another organization only', async () => {
    expect((await uninstall('lonely')).status).toBe(204);
  });
});
