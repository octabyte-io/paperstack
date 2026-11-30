import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { addOtherOrganization } from '../testing/documents.js';
import { postPlugin, shortPluginTimings } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker } from '../testing/test-worker.js';
import { startUploadHarness } from '../testing/upload-harness.js';

/** A plugin that prints a line each time a process of its own loads it, and logs each hook. */
const keeperCode = `console.log('Loaded');
export default {
  onInstall: async (ctx) => { ctx.log.info('Installed'); },
  onEnable: async (ctx) => { ctx.log.info('On'); },
  onDisable: async (ctx) => { ctx.log.info('Off'); },
};`;

describe('a plugin’s own process', () => {
  const folder = TestPluginsFolder.make();
  const pluginTimings = shortPluginTimings();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let worker: RunningWorker;
  let workerLog: RecordingLogger;

  /** Starts a worker on the harness, logging to a fresh logger. */
  async function startWorker(): Promise<void> {
    workerLog = new RecordingLogger();
    worker = await startTestWorker({
      databaseUrl: harness.databaseUrl,
      storageFolder: harness.storageFolder,
      queuePrefix: harness.queuePrefix,
      takesNoJobs: true,
      logger: workerLog,
      pluginTimings,
      env: { PLUGINS_PATH: folder.path },
    });
  }

  beforeAll(async () => {
    await folder.add('keeper', { manifest: testManifest('keeper'), code: keeperCode });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path }, pluginTimings });
    await startWorker();
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  const post = (path: string, body?: unknown) =>
    postPlugin(harness.url, harness.cookie, path, body);

  /** The lines the keeper's code logged, in order. */
  const keeperLines = () => workerLog.from('plugin:keeper').map(({ message }) => message);
  const loads = () => keeperLines().filter((line) => line === 'Loaded').length;

  it('runs only for its hook while the plugin is off, and keeps running while it is on', async () => {
    expect((await post('keeper/install')).status).toBe(200);
    await expect.poll(loads).toBe(1);

    expect((await post('keeper/enable', { approvedScopes: [] })).status).toBe(200);
    await expect.poll(loads).toBe(2);

    expect((await post('keeper/disable')).status).toBe(200);
    expect(keeperLines().at(-1)).toBe('Off');
    // The turn-off ran in the process kept running since the plugin was turned on.
    expect(loads()).toBe(2);

    expect((await post('keeper/enable', { approvedScopes: [] })).status).toBe(200);
    // That process was stopped once the plugin was off.
    await expect.poll(loads).toBe(3);
  });

  it('is started again with the worker while the plugin is on', async () => {
    await worker.close();
    await startWorker();

    await expect.poll(loads).toBe(1);
  });

  it('keeps running while the plugin is on in another organization', async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await harness.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by, enabled)
       values ($1, 'keeper', '1.0.0', $2, true)`,
      [other.organizationId, other.userId],
    );
    await worker.close();
    await startWorker();
    await expect.poll(loads).toBe(1);

    expect((await post('keeper/disable')).status).toBe(200);
    expect((await post('keeper/enable', { approvedScopes: [] })).status).toBe(200);

    expect(keeperLines().slice(-2)).toEqual(['Off', 'On']);
    expect(loads()).toBe(1);
  });
});
