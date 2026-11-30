import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { postPlugin } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker } from '../testing/test-worker.js';
import { startUploadHarness } from '../testing/upload-harness.js';

/** Plugin code that says, as it is turned on, which copy of it is running. */
const codeSaying = (copy: string) => `export default {
  onEnable: async (ctx) => { ctx.log.info('${copy} copy on'); },
};`;

const clash = 'The name belongs to a plugin built into PaperStack';

describe('the built-in plugins place beside the mounted plugins folder', () => {
  const builtIn = TestPluginsFolder.make();
  const mounted = TestPluginsFolder.make();
  const env = { PLUGINS_PATH: mounted.path, BUILT_IN_PLUGINS_PATH: builtIn.path };
  const apiLog = new RecordingLogger();
  const workerLog = new RecordingLogger();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let worker: RunningWorker;

  beforeAll(async () => {
    await builtIn.add('ocr', { manifest: testManifest('ocr'), code: codeSaying('Built-in') });
    await mounted.add('ocr', { manifest: testManifest('ocr'), code: codeSaying('Mounted') });
    await mounted.add('local', { manifest: testManifest('local') });
    harness = await startUploadHarness({ logger: apiLog, env });
    worker = await startTestWorker({
      databaseUrl: harness.databaseUrl,
      storageFolder: harness.storageFolder,
      queuePrefix: harness.queuePrefix,
      takesNoJobs: true,
      logger: workerLog,
      env,
    });
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  const list = async () => {
    const response = await fetch(`${harness.url}/api/v1/plugins`, {
      headers: { cookie: harness.cookie },
    });
    expect(response.status).toBe(200);
    return (await response.json()) as {
      plugins: { name: string; state: string; installed: unknown; official: string }[];
      unreadable: { folder: string; problems: string[] }[];
    };
  };

  it('lists the built-in OCR as available, not installed and official, beside the mounted ones', async () => {
    const { plugins } = await list();

    expect(
      plugins.map(({ name, state, installed, official }) => ({ name, state, installed, official })),
    ).toEqual([
      { name: 'local', state: 'available', installed: null, official: 'no' },
      { name: 'ocr', state: 'available', installed: null, official: 'yes' },
    ]);
  });

  it('lists a mounted ocr folder as can’t be read, and still starts', async () => {
    const { unreadable } = await list();
    const warning = `The plugin folder ocr can’t be read: ${clash}`;

    expect(unreadable).toEqual([{ folder: 'ocr', problems: [clash] }]);
    expect((await fetch(worker.healthUrl)).status).toBe(200);
    expect(apiLog.at('warn')).toEqual([warning]);
    expect(workerLog.at('warn')).toEqual([warning]);
  });

  it('installs and turns on the built-in copy, which the worker runs', async () => {
    const post = (path: string, body?: unknown) =>
      postPlugin(harness.url, harness.cookie, path, body);

    expect((await post('ocr/install')).status).toBe(200);
    expect((await post('ocr/enable', { approvedScopes: [] })).status).toBe(200);

    const lines = () => workerLog.from('plugin:ocr').map(({ message }) => message);
    await expect.poll(lines).toContain('Built-in copy on');
    expect(lines()).not.toContain('Mounted copy on');
    expect((await list()).plugins.find(({ name }) => name === 'ocr')?.state).toBe('enabled');
  });
});
