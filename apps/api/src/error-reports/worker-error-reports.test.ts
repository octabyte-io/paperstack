import { sidewaysJpg } from '@paperstack/config/test-files';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HandlerGaveUp } from '../events/event-handler.js';
import type { RunningWorker } from '../start-worker.js';
import { capturedLines } from '../testing/captured-lines.js';
import { type FakeSentry, startFakeSentry } from '../testing/fake-sentry/fake-sentry.js';
import { addChores, startSortRun } from '../testing/job-plugins.js';
import { addListener } from '../testing/listening-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, postPlugin, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { listQueues } from '../testing/system-work.js';
import { shortDeliveryTimings, StandInHandler } from '../testing/stand-in-handlers.js';
import { startTestWorker } from '../testing/test-worker.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';

// Error reports from the booted worker (ADR 0127), sent to the fake receiver: a job, a handler
// delivery and a plugin job item failing on their last try, and a plugin's failed hook, each
// tagged with its queue and job id (and its plugin and version for a plugin's). A try that runs
// again, a failure already explained, and a plugin's `ctx.log` lines are never sent.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Waits until the fake holds at least `count` reports, and answers their events. */
async function reportsIn(fake: FakeSentry, count = 1) {
  await vi.waitFor(
    () => {
      expect(fake.received.length).toBeGreaterThanOrEqual(count);
    },
    { timeout: 20_000, interval: 50 },
  );
  return fake.received.map(({ event }) => event);
}

describe('error reports from the worker’s own work', () => {
  const { lines, logger, linesWith } = capturedLines();
  let harness: Harness;
  let fake: FakeSentry;
  let workers: RunningWorker[] = [];

  beforeAll(async () => {
    [harness, fake] = await Promise.all([startUploadHarness(), startFakeSentry()]);
  });

  beforeEach(async () => {
    await harness.reset();
    lines.length = 0;
    (fake.received as unknown[]).length = 0;
  });

  afterEach(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    workers = [];
  });

  afterAll(async () => {
    await harness.stop();
    await fake[Symbol.asyncDispose]();
  });

  const startWorker = async (more: Partial<Parameters<typeof startTestWorker>[0]> = {}) => {
    workers.push(
      await startTestWorker({ ...harness, logger, env: { SENTRY_DSN: fake.dsn }, ...more }),
    );
  };

  it('says at start-up where reports are sent', async () => {
    await startWorker({ takesNoJobs: true });

    expect(lines).toContainEqual(
      expect.objectContaining({
        level: 'info',
        context: 'ErrorReports',
        message: `Error reports on: sending to ${fake.host}`,
        app: 'worker',
      }),
    );
  });

  it('reports a thumbnail job on its last try only, with its queue and job id', async () => {
    const storage = new WatchedStorage(harness.storageFolder);
    storage.beforeDownload = () => Promise.reject(new Error('connect ECONNREFUSED'));
    // The worker's catch-up queues it as the worker starts.
    const version = await addStoredVersion(harness, 'image/jpeg', await sidewaysJpg());
    await startWorker({ storage, timings: { timeLimitMs: 30_000, firstRetryMs: 50 } });

    await linesWith({ queue: 'thumbnails', versionId: version.versionId, level: 'error' });

    const [report] = await reportsIn(fake);
    // Four tries ran again before the last one: none of them was reported.
    expect(fake.received).toHaveLength(1);
    expect(report).toMatchObject({
      tags: { app: 'worker', queue: 'thumbnails', job_id: `thumbnail-${version.versionId}` },
      exception: { values: [{ type: 'Error', value: 'connect ECONNREFUSED' }] },
    });
  });

  it('reports a delivery failing its last try, and not a handler that gave up', async () => {
    await startWorker({
      takesNoJobs: true,
      handlers: [
        new StandInHandler('search-text', ['document.created'], () =>
          Promise.reject(new Error('Valkey is restarting')),
        ),
        new StandInHandler('thumbnail', ['document.created'], () =>
          Promise.reject(new HandlerGaveUp('Not for me')),
        ),
      ],
      deliveryTimings: shortDeliveryTimings(),
    });

    const uploaded = await harness.upload([filePart('notes.txt', 'Hello there', 'text/plain')]);
    expect(uploaded.status).toBe(201);
    await linesWith({ handler: 'search-text', level: 'error' });
    await linesWith({ handler: 'thumbnail', level: 'error' });

    const [report] = await reportsIn(fake);
    expect(fake.received).toHaveLength(1);
    expect(report).toMatchObject({
      tags: {
        app: 'worker',
        queue: 'event-deliveries',
        job_id: expect.stringMatching(/:search-text$/) as string,
        request_id: uploaded.headers.get('x-request-id'),
      },
      exception: { values: [{ type: 'Error', value: 'Valkey is restarting' }] },
    });
    expect(report?.tags).not.toHaveProperty('plugin');
  });
});

/** A plugin whose `onEnable` logs a marker with `ctx.log`, then throws. */
const grumpyCode = `export default {
  onEnable: async (ctx) => {
    ctx.log.info('log-marker-5d21 ' + JSON.stringify(Object.keys(process.env)));
    throw new Error('The printer is on fire');
  },
};
`;

describe('error reports of plugins from the worker', () => {
  const folder = TestPluginsFolder.make();
  const { lines, logger, linesWith } = capturedLines();
  let stack: PluginStack;
  let fake: FakeSentry;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    fake = await startFakeSentry();
    await addChores(folder);
    await addListener(folder, 'grouch', { events: ['document.created'], answer: 'throws' });
    await folder.add('grumpy', {
      manifest: testManifest('grumpy', { version: '2.3.4' }),
      code: grumpyCode,
    });
    stack = await startPluginStack({
      folder,
      workerLogger: logger,
      workerEnv: { SENTRY_DSN: fake.dsn },
      apiEnv: { SENTRY_DSN: fake.dsn },
      deliveryTimings: shortDeliveryTimings(),
    });
    await steps.turnOn('chores', []);
  });

  beforeEach(() => {
    lines.length = 0;
    (fake.received as unknown[]).length = 0;
  });

  afterAll(async () => {
    await stack.stop();
    await fake[Symbol.asyncDispose]();
  });

  it('tells Settings → System that reports are on, with the tracker’s host', async () => {
    const { body } = await listQueues(stack, { cookie: stack.cookie });

    expect(body.errorReports).toEqual({ on: true, host: fake.host });
  });

  it('reports a run’s first item failing its last try, once, by a fixed description, tagged with the plugin and its version', async () => {
    // `broken` and `broken-too` fail every try, `hopeless` fails for good at once (ItemFailed):
    // only the first item failing its last try is sent, one report for the run.
    const runId = await startSortRun(stack, {
      items: ['tidy', 'broken', 'broken-too', 'hopeless'],
    });
    await linesWith({ plugin: 'chores', context: 'Plugins', level: 'error' }, 3);

    const [report] = await reportsIn(fake);
    expect(fake.received).toHaveLength(1);
    expect(report).toMatchObject({
      tags: {
        app: 'worker',
        queue: 'plugin-chores',
        job_id: runId,
        plugin: 'chores',
        plugin_version: '1.0.0',
      },
      exception: {
        values: [
          { type: 'PluginFailed', value: 'A plugin job item failed', stacktrace: { frames: [] } },
        ],
      },
    });
    // A plugin's reason is its own free text: it never leaves the server (ADR 0127).
    expect(JSON.stringify(fake.received)).not.toContain('The item is broken');
  });

  it('reports a plugin handler failing its last try, tagged with the plugin', async () => {
    await steps.turnOn('grouch');
    await steps.upload('grouch.txt');
    await linesWith({ handler: 'plugin:grouch', level: 'error' });

    const [report] = await reportsIn(fake);
    expect(fake.received).toHaveLength(1);
    expect(report).toMatchObject({
      tags: { queue: 'event-deliveries', plugin: 'grouch', plugin_version: '1.0.0' },
      exception: { values: [{ type: 'PluginFailed', value: 'A plugin handler failed' }] },
    });
    expect(JSON.stringify(fake.received)).not.toContain('The tag service is busy');
  });

  it('reports a failed hook, never its ctx.log lines; the plugin’s process never sees SENTRY_DSN', async () => {
    await postPlugin(stack.url, stack.cookie, 'grumpy/install');
    const enabled = await postPlugin(stack.url, stack.cookie, 'grumpy/enable', {
      approvedScopes: [],
    });
    expect(enabled.status).toBeGreaterThanOrEqual(400);

    const [report] = await reportsIn(fake);
    expect(report).toMatchObject({
      tags: { app: 'worker', plugin: 'grumpy', plugin_version: '2.3.4' },
      exception: { values: [{ type: 'PluginFailed', value: 'A plugin hook failed' }] },
    });
    expect(JSON.stringify(fake.received)).not.toContain('The printer is on fire');
    expect(JSON.stringify(fake.received)).not.toContain('log-marker-5d21');
    const [logged] = await linesWith({ context: 'plugin:grumpy', level: 'info' });
    expect(logged?.message).toBe('log-marker-5d21 []');
  });
});
