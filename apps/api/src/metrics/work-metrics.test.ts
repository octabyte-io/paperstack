import { sidewaysJpg } from '@paperstack/config/test-files';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HandlerGaveUp } from '../events/event-handler.js';
import type { RunningWorker } from '../start-worker.js';
import { capturedLines } from '../testing/captured-lines.js';
import { addChores, startSortRun } from '../testing/job-plugins.js';
import { newestMetricsUrl, seriesProblems, valueOf } from '../testing/metric-series.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { shortDeliveryTimings, StandInHandler } from '../testing/stand-in-handlers.js';
import { startTestWorker } from '../testing/test-worker.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';

// The worker's own work metrics (ADR 0144): each job, handler delivery and plugin job item that
// ends is counted by how it ended, where its ending line is written, so they always match.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** A scrape of the worker's metrics at `url`. */
async function scrape(url: string): Promise<string> {
  const response = await fetch(url);
  expect(response.status).toBe(200);
  return response.text();
}

/** How many pieces of work of `queue` ended with each outcome, in `text`. */
const finished = (text: string, queue: string) =>
  Object.fromEntries(
    ['done', 'retrying', 'gave_up'].map((outcome) => [
      outcome,
      valueOf(text, 'paperstack_work_finished_total', { queue, outcome }),
    ]),
  );

describe('the worker’s work metrics', () => {
  const { lines, logger, linesWith } = capturedLines();
  let harness: Harness;
  let workers: RunningWorker[] = [];

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
    lines.length = 0;
  });

  afterEach(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    workers = [];
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Starts a worker serving its metrics on any free port, and answers their address. */
  const startWorker = async (more: Partial<Parameters<typeof startTestWorker>[0]> = {}) => {
    workers.push(
      await startTestWorker({ ...harness, logger, env: { METRICS_PORT: '0' }, ...more }),
    );
    return newestMetricsUrl(lines);
  };

  it('count the thumbnail and file-text jobs of an upload as done, with their durations', async () => {
    const metricsUrl = await startWorker();
    const before = await scrape(metricsUrl);
    expect(finished(before, 'thumbnails')).toEqual({ done: 0, retrying: 0, gave_up: 0 });
    expect(finished(before, 'file-texts')).toEqual({ done: 0, retrying: 0, gave_up: 0 });

    expect(
      (await harness.upload([filePart('notes.txt', 'Hello there', 'text/plain')])).status,
    ).toBe(201);
    for (const queue of ['thumbnails', 'file-texts'])
      await linesWith({ queue, message: 'Job done' });
    await linesWith({ handler: 'search-text', message: 'Delivery done' });

    const text = await scrape(metricsUrl);
    expect(finished(text, 'thumbnails')).toEqual({ done: 1, retrying: 0, gave_up: 0 });
    expect(finished(text, 'file-texts')).toEqual({ done: 1, retrying: 0, gave_up: 0 });
    expect(finished(text, 'event-deliveries').done).toBeGreaterThanOrEqual(2);
    for (const queue of ['thumbnails', 'file-texts']) {
      expect(valueOf(text, 'paperstack_work_duration_seconds_count', { queue })).toBe(1);
    }
    expect(seriesProblems(text)).toEqual([]);
  });

  it('count a failed job try that runs again as retrying, and its last try as gave_up', async () => {
    const storage = new WatchedStorage(harness.storageFolder);
    storage.beforeDownload = () => Promise.reject(new Error('connect ECONNREFUSED'));
    // The worker's catch-up queues it as the worker starts.
    const version = await addStoredVersion(harness, 'image/jpeg', await sidewaysJpg());
    const metricsUrl = await startWorker({
      storage,
      timings: { timeLimitMs: 30_000, firstRetryMs: 50 },
    });

    await linesWith({ queue: 'thumbnails', versionId: version.versionId, level: 'error' });

    const text = await scrape(metricsUrl);
    expect(finished(text, 'thumbnails')).toEqual({ done: 0, retrying: 4, gave_up: 1 });
    expect(valueOf(text, 'paperstack_work_duration_seconds_count', { queue: 'thumbnails' })).toBe(
      5,
    );
  });

  it('count a failed delivery try that runs again as retrying, and its last try as gave_up', async () => {
    const failing = new StandInHandler('search-text', ['document.created'], () =>
      Promise.reject(new Error('Valkey is restarting')),
    );
    const givingUp = new StandInHandler('thumbnail', ['document.created'], () =>
      Promise.reject(new HandlerGaveUp('Not for me')),
    );
    const metricsUrl = await startWorker({
      takesNoJobs: true,
      handlers: [failing, givingUp],
      deliveryTimings: shortDeliveryTimings(),
    });

    expect(
      (await harness.upload([filePart('notes.txt', 'Hello there', 'text/plain')])).status,
    ).toBe(201);
    await linesWith({ handler: 'search-text', level: 'error' });
    await linesWith({ handler: 'thumbnail', level: 'error' });

    const text = await scrape(metricsUrl);
    expect(finished(text, 'event-deliveries')).toEqual({ done: 0, retrying: 4, gave_up: 2 });
    expect(seriesProblems(text)).toEqual([]);
  });
});

describe('the worker’s plugin job item metrics', () => {
  const folder = TestPluginsFolder.make();
  const { lines, logger, linesWith } = capturedLines();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addChores(folder);
    stack = await startPluginStack({
      folder,
      workerLogger: logger,
      workerEnv: { METRICS_PORT: '0' },
    });
    await steps.turnOn('chores', []);
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('count each job item under its plugin by how it ended, leaving out the listing step', async () => {
    const metricsUrl = newestMetricsUrl(lines);

    // `broken` fails every try; `hopeless` fails for good at once.
    await startSortRun(stack, { items: ['tidy', 'broken', 'hopeless'] });
    await linesWith({ plugin: 'chores', message: 'Job item done' });
    await linesWith({ plugin: 'chores', context: 'Plugins', level: 'error' }, 2);

    const text = await scrape(metricsUrl);
    const items = (outcome: string) =>
      valueOf(text, 'paperstack_plugin_job_items_finished_total', { plugin: 'chores', outcome });
    expect([items('done'), items('retrying'), items('gave_up')]).toEqual([1, 4, 2]);
    expect(
      valueOf(text, 'paperstack_plugin_job_item_duration_seconds_count', { plugin: 'chores' }),
    ).toBe(7);
    expect(seriesProblems(text)).toEqual([]);
  });
});
