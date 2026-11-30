import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker } from '../testing/test-worker.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { paperstackVersion } from '../version.js';

/** Plugin code that leaves a `loaded` file next to itself the moment anything loads it. */
const spyCode = `import { writeFileSync } from 'node:fs';
writeFileSync(new URL('./loaded', import.meta.url), 'loaded');
export default {};
`;

describe('reading the plugins folder at start-up', () => {
  const folder = TestPluginsFolder.make();
  const apiLog = new RecordingLogger();
  const workerLog = new RecordingLogger();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let worker: RunningWorker;

  beforeAll(async () => {
    await folder.add('spy', { manifest: testManifest('spy'), code: spyCode });
    await folder.add('bad-json', { manifest: '[1, 2', packageJson: { main: 42 } });
    await folder.add('copy-a', { manifest: testManifest('copy') });
    await folder.add('copy-b', { manifest: testManifest('copy') });
    harness = await startUploadHarness({ logger: apiLog, env: { PLUGINS_PATH: folder.path } });
    worker = await startTestWorker({
      databaseUrl: harness.databaseUrl,
      storageFolder: harness.storageFolder,
      queuePrefix: harness.queuePrefix,
      takesNoJobs: true,
      logger: workerLog,
      env: { PLUGINS_PATH: folder.path },
    });
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  it('never loads plugin code in the api or the worker', async () => {
    const response = await fetch(`${harness.url}/api/v1/plugins/spy`, {
      headers: { cookie: harness.cookie },
    });

    expect(response.status).toBe(200);
    expect(await folder.has('spy/loaded')).toBe(false);
    // The spy does tell when loaded.
    await import(`${folder.path}/spy/index.js`);
    expect(await folder.has('spy/loaded')).toBe(true);
  });

  it('starts the api and the worker despite folders that can’t be read and duplicate ones, logging each with its reasons', async () => {
    const expected = [
      'The plugin folder bad-json can’t be read: "main" in package.json must be a file path; manifest.json is not valid JSON',
      'The plugin folder copy-a can’t be read: Two plugins are named copy',
      'The plugin folder copy-b can’t be read: Two plugins are named copy',
    ];

    expect((await fetch(worker.healthUrl)).status).toBe(200);
    expect(apiLog.at('warn')).toEqual(expected);
    expect(workerLog.at('warn')).toEqual(expected);
  });
});

describe('a plugins folder that is missing', () => {
  const logger = new RecordingLogger();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const missing = `${TestPluginsFolder.make().path}/not-here`;

  beforeAll(async () => {
    harness = await startUploadHarness({ logger, env: { PLUGINS_PATH: missing } });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('still lets the api start, with no plugins, and says so in the log', async () => {
    const response = await fetch(`${harness.url}/api/v1/plugins`, {
      headers: { cookie: harness.cookie },
    });

    expect(await response.json()).toEqual({
      paperstackVersion,
      plugins: [],
      unreadable: [],
      kept: [],
    });
    expect(logger.at('warn')).toEqual([
      `The plugins folder ${missing} can’t be read, so no plugins were found`,
    ]);
  });
});
