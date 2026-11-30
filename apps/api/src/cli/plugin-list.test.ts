import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { addDataPlugin, keepNotes, notesTable } from '../testing/data-plugins.js';
import { runCommand } from '../testing/fake-terminal.js';
import {
  callPlugin,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { testManifest, TestPluginsFolder } from '../testing/plugins-folder.js';

// `paperstack plugin list` against the real api and worker, read through the api's local-only
// door. Acme Docs has CLI-on, CLI-grow and CLI-keyed on, CLI-off and CLI-gone off; after a restart
// CLI-grow asks for one scope more, CLI-gone's folder is gone, and CLI-keyed's required secret was
// cleared. CLI-free is never installed and CLI-later doesn't fit; CLI-pad and CLI-kept keep data
// from an earlier install, CLI-kept's folder gone; the folder cli-broken can't be read.

describe('paperstack plugin list', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  const plugin = (name: string, fields: Record<string, unknown> = {}) =>
    folder.add(name, { manifest: testManifest(name, fields) });

  beforeAll(async () => {
    await plugin('cli-on', { scopes: ['documents:read'] });
    await plugin('cli-off');
    await plugin('cli-free');
    await plugin('cli-later', { paperstack: '>=99.0.0' });
    await plugin('cli-grow');
    await plugin('cli-gone');
    await plugin('cli-keyed', {
      settings: [{ key: 'apiKey', type: 'secret', label: 'API key', required: true }],
    });
    await addDataPlugin(folder, 'cli-pad', { '0000_notes': [notesTable] });
    await folder.add('cli-broken', { manifest: '{ not json' });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    const post = async (path: string, body?: unknown) => {
      expect((await postPlugin(stack.url, stack.cookie, path, body)).status).toBe(200);
    };
    for (const name of ['cli-on', 'cli-off', 'cli-grow', 'cli-gone', 'cli-keyed']) {
      await post(`${name}/install`);
    }
    const saved = await callPlugin(stack.url, stack.cookie, 'PATCH', 'cli-keyed/settings', {
      settings: { apiKey: 'sk-live-1234' },
    });
    expect(saved.status).toBe(200);
    await post('cli-on/enable', { approvedScopes: ['documents:read'] });
    await post('cli-grow/enable', { approvedScopes: [] });
    await post('cli-keyed/enable', { approvedScopes: [] });
    await stack.sql(`delete from plugin_secrets where key = 'apiKey'`);
    const organization = stack.owner.organizationId;
    await keepNotes(stack.databaseUrl, 'cli-pad', organization);
    await keepNotes(stack.databaseUrl, 'cli-kept', organization);
    await folder.add('cli-grow', {
      manifest: testManifest('cli-grow', { version: '2.0.0', scopes: ['documents:read'] }),
    });
    await folder.remove('cli-gone');
    stack = await stack.restart();
  });

  afterAll(async () => {
    await stack.stop();
  });

  const list = (...flags: string[]) => runCommand(['plugin', 'list', ...flags], stack.commandEnv);

  /** What Settings → Plugins gets for its list. */
  const webList = async () => (await callPlugin(stack.url, stack.cookie, 'GET', '')).body;

  it('shows every plugin in one table, in the web’s words, on first, can’t be read last', async () => {
    const { unreadable } = (await webList()) as { unreadable: { problems: string[] }[] };

    const ran = await list();

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out.map((line) => line.split(/ {3,}/))).toEqual([
      ['NAME', 'VERSION', 'STATE', 'PROBLEMS'],
      ['cli-grow', '2.0.0', 'on', 'Needs approval: documents:read'],
      ['cli-keyed', '1.0.0', 'on (held off)', 'Needs settings: API key'],
      ['cli-on', '1.0.0', 'on'],
      ['cli-gone', '1.0.0', 'off (held off)', 'Its folder is missing from the plugins folder'],
      ['cli-off', '1.0.0', 'off'],
      ['cli-free', '1.0.0', 'available'],
      [
        'cli-later',
        '1.0.0',
        'available',
        expect.stringMatching(/^Cli-later needs PaperStack >=99\.0\.0, this is \d.*\.$/),
      ],
      ['cli-pad', '1.0.0', 'available'],
      ['cli-kept', '-', 'kept data', '1 record (under 0.1 MB) kept, folder gone'],
      ['cli-pad', '-', 'kept data', '1 record (under 0.1 MB) kept, picked up on install'],
      ['cli-broken', '-', 'can’t be read', unreadable[0]?.problems.join('; ')],
    ]);
  });

  it('under --json prints exactly the listPlugins answer the web gets', async () => {
    const ran = await list('--json');

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out).toHaveLength(1);
    expect(JSON.parse(ran.out[0] ?? '')).toEqual(await webList());
  });

  it('needs no --as and records nothing in the audit log', async () => {
    const before = await readAuditLog(stack.url, stack.cookie);

    expect((await list()).code).toBe(0);
    expect((await list('--json')).code).toBe(0);

    expect(await readAuditLog(stack.url, stack.cookie)).toEqual(before);
  });

  it('refuses words after list as a wrong call', async () => {
    expect(await list('cli-on')).toEqual({
      code: 2,
      out: [],
      err: [
        'error: plugin list takes no arguments.',
        'Run `paperstack plugin list --help` to see how to use it.',
      ],
    });
  });
});
