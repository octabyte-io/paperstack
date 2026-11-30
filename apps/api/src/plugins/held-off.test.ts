import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readEntriesWithEvents } from '../testing/audit.js';
import {
  deletePlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

/** A plugin that prints a line each time a process of its own loads it, and logs each hook. */
const lampCode = `console.log('Loaded');
export default {
  onEnable: async (ctx) => { ctx.log.info('On'); },
  onDisable: async (ctx) => { ctx.log.info('Off'); },
};`;

const lamp = (fields: Record<string, unknown> = {}) => ({
  manifest: testManifest('lamp', fields),
  code: lampCode,
});

describe('held-off plugins', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let workerLog = new RecordingLogger();

  beforeAll(async () => {
    await folder.add('lamp', lamp());
    await folder.add('spare', { manifest: testManifest('spare') });
    await folder.addHello();
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    for (const name of ['lamp', 'spare', 'hello']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    expect((await post('lamp/enable', { approvedScopes: [] })).status).toBe(200);
    expect((await post('hello/enable', { approvedScopes: ['documents:read'] })).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  /** Restarts PaperStack, logging the new worker to a fresh logger. */
  async function restart(): Promise<void> {
    workerLog = new RecordingLogger();
    stack = await stack.restart({ workerLogger: workerLog });
  }

  const list = async () =>
    (await (
      await fetch(`${stack.url}/api/v1/plugins`, { headers: { cookie: stack.cookie } })
    ).json()) as {
      plugins: { name: string }[];
      unreadable: { folder: string; problems: string[] }[];
    };
  const inList = async (name: string) => (await list()).plugins.find((p) => p.name === name);
  const get = async (name: string) => {
    const response = await fetch(`${stack.url}/api/v1/plugins/${name}`, {
      headers: { cookie: stack.cookie },
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const lampLines = () => workerLog.from('plugin:lamp').map(({ message }) => message);

  it('holds off, after a restart, an installed plugin whose folder went missing, broke or stopped fitting, keeping what was saved', async () => {
    await folder.remove('hello');
    await folder.add('lamp', lamp({ colour: 'red' }));
    await folder.add('spare', { manifest: testManifest('spare', { paperstack: '>=99' }) });

    await restart();

    const { unreadable } = await list();
    expect(unreadable).toEqual([{ folder: 'lamp', problems: [expect.any(String)] }]);
    expect(await inList('hello')).toMatchObject({
      name: 'hello',
      displayName: 'Hello',
      version: '1.0.0',
      state: 'missing',
      installed: { version: '1.0.0', enabled: true, approvedScopes: ['documents:read'] },
      problems: ['Its folder is missing from the plugins folder'],
    });
    expect(await inList('lamp')).toMatchObject({
      displayName: 'Lamp',
      state: 'cant_be_read',
      installed: { enabled: true },
      problems: unreadable[0]?.problems,
    });
    expect(await inList('spare')).toMatchObject({
      state: 'doesnt_fit',
      installed: { enabled: false },
    });
    expect((await get('hello')).body).toMatchObject({ state: 'missing' });
  });

  it('runs no process for a held-off plugin', async () => {
    expect((await get('lamp')).status).toBe(200);

    expect(lampLines()).toEqual([]);
  });

  it('never turns a held-off plugin on', async () => {
    expect(await post('spare/enable', { approvedScopes: [] })).toMatchObject({
      status: 409,
      body: { code: 'plugin_doesnt_fit' },
    });
    expect((await post('hello/disable')).status).toBe(200);

    expect(await post('hello/enable', { approvedScopes: [] })).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_held_off',
        detail: 'Hello’s folder is missing or can’t be read, so it can’t be turned on.',
      },
    });
  });

  it('turns a held-off plugin off without running its hook, and records it', async () => {
    const answer = await post('lamp/disable');

    expect(answer).toMatchObject({
      status: 200,
      body: { plugin: { state: 'cant_be_read', installed: { enabled: false } }, warning: null },
    });
    expect(lampLines()).toEqual([]);
    const [entry] = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.disabled',
    );
    expect(entry).toMatchObject({
      doer: { kind: 'person', userId: stack.owner.userId },
      subject: { kind: 'plugin', id: 'lamp', name: 'Lamp' },
      details: { version: '1.0.0', cleanUpFailed: false, heldOff: true },
      event: { name: 'plugin.disabled', data: {} },
    });
  });

  it('uninstalls a held-off plugin, even one whose folder is missing', async () => {
    const answer = await deletePlugin(stack.url, stack.cookie, 'hello');

    expect(answer).toMatchObject({ status: 204 });
    expect(await inList('hello')).toBeUndefined();
    expect((await get('hello')).status).toBe(404);
    const [entry] = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.uninstalled',
    );
    expect(entry).toMatchObject({
      subject: { kind: 'plugin', id: 'hello', name: 'Hello' },
      details: { version: '1.0.0' },
    });
  });

  it('brings a fixed plugin back as it was after a restart, on if it was on', async () => {
    expect((await post('lamp/enable', { approvedScopes: [] })).body).toMatchObject({
      code: 'plugin_held_off',
    });
    await folder.add('lamp', lamp());
    await folder.add('spare', { manifest: testManifest('spare') });
    await restart();
    expect((await post('lamp/enable', { approvedScopes: [] })).status).toBe(200);
    await folder.add('lamp', lamp({ colour: 'red' }));
    await restart();
    await folder.add('lamp', lamp());

    await restart();

    expect(await inList('lamp')).toMatchObject({ state: 'enabled', installed: { enabled: true } });
    expect(await inList('spare')).toMatchObject({ state: 'installed', problems: [] });
    // Its process runs again, as for any plugin that is on.
    await expect.poll(() => lampLines().filter((line) => line === 'Loaded').length).toBe(1);
  });
});

describe('an installed plugin whose new code handles an event its manifest doesn’t list', () => {
  const folder = TestPluginsFolder.make();
  const manifest = testManifest('gadget', { scopes: ['documents:read'] });
  let stack: PluginStack;

  beforeAll(async () => {
    await folder.add('gadget', { manifest, code: lampCode });
    stack = await startPluginStack({ folder });
    expect((await post('gadget/install')).status).toBe(200);
    expect((await post('gadget/enable', { approvedScopes: ['documents:read'] })).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const gadget = async () =>
    (await (
      await fetch(`${stack.url}/api/v1/plugins/gadget`, { headers: { cookie: stack.cookie } })
    ).json()) as { state: string };

  it('is held off as “Can’t be read” once the worker loads it, and can only be turned off', async () => {
    await folder.add('gadget', {
      manifest,
      code: `export default { events: { 'document.created': async () => {} } };`,
    });
    stack = await stack.restart();

    await expect.poll(async () => (await gadget()).state).toBe('cant_be_read');
    expect(await gadget()).toMatchObject({
      installed: { enabled: true },
      problems: [expect.stringContaining('document.created')],
    });
    expect((await post('gadget/disable')).body).toMatchObject({ warning: null });
    expect(await post('gadget/enable', { approvedScopes: [] })).toMatchObject({
      status: 409,
      body: { code: 'plugin_held_off' },
    });
  });
});
