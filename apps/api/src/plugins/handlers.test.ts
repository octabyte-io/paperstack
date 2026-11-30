import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startPluginStack, type PluginStack, postPlugin } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

/** What the plugins list answers. */
interface Listed {
  plugins: { name: string; state: string }[];
  unreadable: { folder: string; problems: string[] }[];
}

describe('a plugin’s event handlers against its manifest', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    // Handles an event its manifest doesn't list.
    await folder.add('chatty-folder', {
      manifest: testManifest('chatty', {
        scopes: ['documents:read'],
        events: ['document.updated'],
      }),
      code: `export default {
        events: {
          'document.created': async () => {},
          'document.updated': async () => {},
        },
      };`,
    });
    // Lists an event it has no handler for.
    await folder.add('quiet', {
      manifest: testManifest('quiet', { scopes: ['documents:read'], events: ['document.created'] }),
      code: 'export default { onInstall: async (ctx) => { ctx.log.info("Installed"); } };',
    });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const list = async (): Promise<Listed> => {
    const response = await fetch(`${stack.url}/api/v1/plugins`, {
      headers: { cookie: stack.cookie },
    });
    return (await response.json()) as Listed;
  };

  it('makes a plugin whose code handles an unlisted event “Can’t be read” once it loads, saying why', async () => {
    expect((await list()).plugins.map(({ name }) => name)).toEqual(['chatty', 'quiet']);

    expect(await postPlugin(stack.url, stack.cookie, 'chatty/install')).toMatchObject({
      status: 422,
      body: { detail: expect.stringContaining('document.created') as unknown },
    });

    await expect
      .poll(async () => (await list()).unreadable)
      .toEqual([
        {
          folder: 'chatty-folder',
          problems: ['Its code handles document.created, which its manifest doesn’t list'],
        },
      ]);
    const { plugins } = await list();
    expect(plugins.map(({ name }) => name)).toEqual(['quiet']);

    const details = await fetch(`${stack.url}/api/v1/plugins/chatty`, {
      headers: { cookie: stack.cookie },
    });
    expect(details.status).toBe(404);
    expect(await postPlugin(stack.url, stack.cookie, 'chatty/install')).toMatchObject({
      status: 404,
      body: { code: 'plugin_not_found' },
    });
    expect(await stack.sql('select * from installed_plugins')).toEqual([]);
    expect(workerLog.from('Plugins').map(({ message }) => message)).toContainEqual(
      'The plugin chatty can’t be read: Its code handles document.created, which its manifest doesn’t list',
    );
  });

  it('only warns about a listed event without a handler', async () => {
    expect((await postPlugin(stack.url, stack.cookie, 'quiet/install')).status).toBe(200);

    await expect
      .poll(() => workerLog.from('Plugins'))
      .toContainEqual({
        level: 'warn',
        message: 'The plugin quiet lists document.created, but its code has no handler for it',
      });

    expect((await list()).plugins).toMatchObject([{ name: 'quiet', state: 'installed' }]);
  });
});
