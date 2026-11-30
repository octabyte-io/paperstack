import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { capturedLines } from '../testing/captured-lines.js';
import { newestMetricsUrl, seriesIn, seriesProblems, valueOf } from '../testing/metric-series.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { SkippingClock } from '../testing/test-clock.js';
import { addEventLines, addJobRun, installPlugin, listQueues } from '../testing/system-work.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { startValkeyGate, type ValkeyGate } from '../testing/valkey-gate.js';

// The api's queue metrics (ADR 0144): the same numbers Settings → System shows, read afresh on
// each scrape, for the whole install. The worker here delivers events but takes no jobs, so the
// jobs an upload queues stay waiting.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const jobs = [{ key: 'sweep', label: 'Sweep' }];

/** A scrape of the api's metrics at `url`. */
async function scrape(url: string): Promise<string> {
  const response = await fetch(url);
  expect(response.status).toBe(200);
  return response.text();
}

/** A plugin folder with plugin `chores`, which has a job, installed and on with one waiting run. */
async function withChores(folder: TestPluginsFolder) {
  await folder.add('chores', { manifest: testManifest('chores', { jobs }) });
  return async (harness: Harness) => {
    const chores = await installPlugin(harness, 'chores', true);
    for (const state of ['waiting', 'running', 'finished_with_failures'])
      await addJobRun(harness, chores, 'chores', state);
  };
}

describe('the api’s queue metrics', () => {
  const folder = TestPluginsFolder.make();
  const { lines, logger } = capturedLines();
  let harness: Harness;
  let worker: RunningWorker;
  let metricsUrl: string;
  const clock = new SkippingClock();

  beforeAll(async () => {
    const addChores = await withChores(folder);
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path, METRICS_PORT: '0' },
      logger,
      clock,
    });
    metricsUrl = newestMetricsUrl(lines);
    worker = await startTestWorker({
      databaseUrl: harness.databaseUrl,
      storageFolder: harness.storageFolder,
      queuePrefix: harness.queuePrefix,
      takesNoJobs: true,
    });
    await addChores(harness);
    const { body, contentType } = multipart([filePart('notes.txt', 'Hello there', 'text/plain')]);
    expect((await harness.post(body, { 'content-type': contentType })).status).toBe(201);
    // Once its events are delivered, the upload's thumbnail job waits for a worker to take it.
    await vi.waitFor(
      async () => {
        const { body: shown } = await listQueues(harness, { cookie: harness.cookie });
        const [thumbnails, , deliveries] = shown.queues as { waiting: number }[];
        expect(thumbnails?.waiting).toBeGreaterThan(0);
        expect(deliveries?.waiting).toBe(0);
      },
      { timeout: 30_000, interval: 200 },
    );
  });

  afterAll(async () => {
    await worker.close();
    await harness.api.close();
  });

  it('after an upload, report the same queue items and plugin job runs as GET /api/v1/system/queues', async () => {
    const text = await scrape(metricsUrl);
    const { body } = await listQueues(harness, { cookie: harness.cookie });

    expect(valueOf(text, 'paperstack_queue_items', { queue: 'thumbnails', state: 'waiting' })).toBe(
      1,
    );
    for (const row of body.queues as Record<string, number | string | null>[]) {
      for (const state of ['waiting', 'running', 'failed']) {
        const labels = { queue: String(row.queue), state };
        expect(valueOf(text, 'paperstack_queue_items', labels)).toBe(row[state] ?? undefined);
      }
    }
    expect(
      valueOf(text, 'paperstack_plugin_job_runs', { plugin: 'chores', state: 'waiting' }),
    ).toBe(1);
    expect(
      valueOf(text, 'paperstack_plugin_job_runs', { plugin: 'chores', state: 'running' }),
    ).toBe(1);
    expect(valueOf(text, 'paperstack_plugin_job_runs', { plugin: 'chores', state: 'failed' })).toBe(
      1,
    );
    expect(valueOf(text, 'paperstack_queue_server_up')).toBe(1);
  });

  it('report how long the oldest item of each queue has been waiting, and keep to the allowed labels', async () => {
    const text = await scrape(metricsUrl);

    const oldest = seriesIn(text).filter(
      ({ name }) => name === 'paperstack_queue_oldest_waiting_seconds',
    );
    expect(oldest.map(({ labels }) => labels.queue).sort()).toEqual([
      'event-deliveries',
      'file-texts',
      'thumbnails',
    ]);
    for (const { value } of oldest) expect(value).toBeGreaterThanOrEqual(0);
    // The upload's thumbnail job has waited a little; no event delivery waits.
    const waited = (queue: string) => oldest.find(({ labels }) => labels.queue === queue)?.value;
    expect(waited('thumbnails')).toBeGreaterThan(0);
    expect(waited('event-deliveries')).toBe(0);
    expect(seriesProblems(text)).toEqual([]);
  });

  it('read how long the oldest item has waited from the api’s clock', async () => {
    const before = valueOf(await scrape(metricsUrl), 'paperstack_queue_oldest_waiting_seconds', {
      queue: 'thumbnails',
    });
    clock.skip(60 * 60 * 1000);

    const after = valueOf(await scrape(metricsUrl), 'paperstack_queue_oldest_waiting_seconds', {
      queue: 'thumbnails',
    });
    expect((after ?? 0) - (before ?? 0)).toBeGreaterThanOrEqual(3600);
  });

  it('tell Settings → System that metrics are on, with the port they are served on', async () => {
    const { body } = await listQueues(harness, { cookie: harness.cookie });

    expect(body.metrics).toEqual({ on: true, port: Number(new URL(metricsUrl).port) });
  });
});

describe('the api’s queue metrics while the queue server is down', () => {
  const folder = TestPluginsFolder.make();
  const { lines, logger } = capturedLines();
  let gate: ValkeyGate;
  let harness: Harness;
  let metricsUrl: string;

  beforeAll(async () => {
    const addChores = await withChores(folder);
    gate = await startValkeyGate();
    gate.open();
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path, METRICS_PORT: '0', REDIS_URL: gate.url },
      logger,
    });
    metricsUrl = newestMetricsUrl(lines);
    await addChores(harness);
    await addEventLines(harness, { thumbnail: 'failed', search: 'waiting' });
  });

  afterAll(async () => {
    await harness.api.close();
    await gate.stop();
  });

  it('report the queue server down and leave out the job queues, while event deliveries and plugins still answer', async () => {
    gate.shut();

    const startedAt = Date.now();
    const text = await scrape(metricsUrl);

    expect(Date.now() - startedAt).toBeLessThan(3000);
    expect(valueOf(text, 'paperstack_queue_server_up')).toBe(0);
    const queuesReported = seriesIn(text)
      .filter(
        ({ name }) => name.startsWith('paperstack_queue_') && name !== 'paperstack_queue_server_up',
      )
      .map(({ labels }) => labels.queue);
    expect(new Set(queuesReported)).toEqual(new Set(['event-deliveries']));
    const deliveries = { queue: 'event-deliveries' };
    expect(valueOf(text, 'paperstack_queue_items', { ...deliveries, state: 'waiting' })).toBe(1);
    expect(valueOf(text, 'paperstack_queue_items', { ...deliveries, state: 'failed' })).toBe(1);
    expect(valueOf(text, 'paperstack_queue_items', { ...deliveries, state: 'running' })).toBe(
      undefined,
    );
    expect(
      valueOf(text, 'paperstack_plugin_job_runs', { plugin: 'chores', state: 'waiting' }),
    ).toBe(1);
    expect(seriesProblems(text)).toEqual([]);
  });
});
