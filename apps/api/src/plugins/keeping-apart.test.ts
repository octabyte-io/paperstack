import { textFile } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  startPluginStack,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { uploadAndLookAtThumbnail } from '../testing/test-worker.js';

/** Small plugins, each breaking (or not) in its own way. */
const plugins = {
  // Takes ever more memory as it installs.
  greedy: `export default {
    onInstall: async () => {
      const kept = [];
      for (;;) kept.push(new Array(1e6).fill(1.5));
    },
  };`,
  // Turns on fine, then crashes a moment later; turns off fine.
  crasher: `export default {
    onEnable: async (ctx) => {
      setTimeout(() => { throw new Error('Out of paper'); }, 100);
      ctx.log.info('On');
    },
    onDisable: async (ctx) => { ctx.log.info('Off'); },
  };`,
  // Never ends its install, ignoring its signal.
  hanger: `export default { onInstall: () => new Promise(() => {}) };`,
  // Each says which process it runs in.
  left: `export default {
    onInstall: async (ctx) => { ctx.log.info('Process ' + String(process.pid)); },
  };`,
  right: `export default {
    onInstall: async (ctx) => { ctx.log.info('Process ' + String(process.pid)); },
  };`,
};

describe('a plugin that misbehaves harms only itself', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    await folder.addHello();
    for (const [name, code] of Object.entries(plugins)) {
      await folder.add(name, { manifest: testManifest(name), code });
    }
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      workerEnv: { PLUGIN_MEMORY_MB: '64' },
      // These tests are about memory, crashes and processes, not time limits: with the short 2 seconds, a
      // plugin process starting on a busy machine ran out of time before it could run out of memory. The
      // hanging plugin is stopped all the same, only after 15 seconds.
      timings: roomyPluginTimings(),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const linesOf = (name: string) => workerLog.from(`plugin:${name}`).map(({ message }) => message);
  const errorsOf = (name: string) =>
    workerLog
      .from(`plugin:${name}`)
      .filter(({ level }) => level === 'error')
      .map(({ message }) => message);

  it('stops a plugin that takes more than PLUGIN_MEMORY_MB, says so and logs it', async () => {
    expect(await post('greedy/install')).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_step_failed',
        detail: expect.stringContaining('more than its 64 MB of memory') as unknown,
      },
    });
    expect(errorsOf('greedy')).toContainEqual(
      expect.stringContaining('more than its 64 MB of memory'),
    );

    // Hello runs fine in a process of its own with the same cap.
    expect((await post('hello/install')).status).toBe(200);
  });

  it('logs a crash, and runs the plugin’s next hook in a new process, the plugin still on', async () => {
    expect((await post('crasher/install')).status).toBe(200);
    expect((await post('crasher/enable', { approvedScopes: [] })).status).toBe(200);

    await expect
      .poll(() => errorsOf('crasher'))
      .toContainEqual(expect.stringMatching(/The plugin’s process stopped .*Out of paper/));
    const listed = await fetch(`${stack.url}/api/v1/plugins/crasher`, {
      headers: { cookie: stack.cookie },
    });
    expect(await listed.json()).toMatchObject({ state: 'enabled' });

    expect(await post('crasher/disable')).toMatchObject({ status: 200, body: { warning: null } });
    expect(linesOf('crasher').at(-1)).toBe('Off');
  });

  it('runs each plugin in a child process of its own', async () => {
    expect((await post('left/install')).status).toBe(200);
    expect((await post('right/install')).status).toBe(200);

    const [left] = linesOf('left');
    const [right] = linesOf('right');
    expect(left).toMatch(/^Process \d+$/);
    expect(right).toMatch(/^Process \d+$/);
    expect(left).not.toBe(right);
    expect([left, right]).not.toContain(`Process ${String(process.pid)}`);
  });

  it('makes thumbnails and file texts, and runs other plugins, while one plugin hangs', async () => {
    const hanging = post('hanger/install');

    const look = await uploadAndLookAtThumbnail(stack, 'notes.txt', textFile('txt'), 'text/plain');
    expect(look.format).toBe('webp');
    await expect
      .poll(async () => (await stack.sql('select body from document_version_texts')).length)
      .toBe(1);
    expect((await post('hello/enable', { approvedScopes: ['documents:read'] })).status).toBe(200);

    expect(await hanging).toMatchObject({ status: 422, body: { code: 'plugin_step_timed_out' } });
  });
});
