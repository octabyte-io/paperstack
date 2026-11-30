import { Counter, Registry } from 'prom-client';
import { describe, expect, it } from 'vitest';
import { addQueueMetrics } from '../system/queue-metrics.js';
import type { InstallWork } from '../system/system.service.js';
import { seriesIn, seriesProblems, valueOf } from '../testing/metric-series.js';
import { HttpMetrics } from './http-metrics.js';
import { Metrics } from './metrics.js';
import { WorkMetrics } from './work-metrics.js';

/** The `paperstack_` metric names `metrics` holds, sorted. */
async function ourNames(metrics: Metrics): Promise<string[]> {
  const names = (await metrics.registry.getMetricsAsJSON()).map(({ name }) => name);
  return names.filter((name) => name.startsWith('paperstack_')).sort();
}

/** The install's background work as the api's queue metrics read it, with one plugin. */
const work: InstallWork = {
  queues: [
    { queue: 'thumbnails', reachable: true, waiting: 3, running: 1, failed: 2 },
    { queue: 'file-texts', reachable: true, waiting: 0, running: 0, failed: 0 },
    { queue: 'event-deliveries', reachable: true, waiting: 4, running: null, failed: 1 },
  ],
  plugins: [
    {
      name: 'chores',
      displayName: 'Chores',
      waiting: 2,
      running: 1,
      endedWithFailures: 1,
      standing: 'on',
    },
  ],
  oldestWaitingSeconds: { thumbnails: 12.5, 'file-texts': 0, 'event-deliveries': 3 },
};

/** The api's registry, with its request metrics and its queue metrics reading `work`. */
function apiMetrics(): { metrics: Metrics; http: HttpMetrics } {
  const metrics = new Metrics('api', '1.2.3');
  addQueueMetrics(metrics, () => Promise.resolve(work));
  return { metrics, http: new HttpMetrics(metrics) };
}

describe('the metrics registry', () => {
  it('holds exactly the fixed paperstack_ list of each app, beside the Node and process defaults', async () => {
    const { metrics: api } = apiMetrics();
    const worker = new Metrics('worker', '1.2.3');
    new WorkMetrics(worker);

    expect(await ourNames(api)).toEqual([
      'paperstack_build_info',
      'paperstack_http_request_duration_seconds',
      'paperstack_http_requests_total',
      'paperstack_plugin_job_runs',
      'paperstack_queue_items',
      'paperstack_queue_oldest_waiting_seconds',
      'paperstack_queue_server_up',
    ]);
    expect(await ourNames(worker)).toEqual([
      'paperstack_build_info',
      'paperstack_plugin_job_item_duration_seconds',
      'paperstack_plugin_job_items_finished_total',
      'paperstack_work_duration_seconds',
      'paperstack_work_finished_total',
    ]);
    const names = seriesIn(await worker.registry.metrics()).map(({ name }) => name);
    expect(names).toContain('process_cpu_user_seconds_total');
    expect(names).toContain('nodejs_heap_size_used_bytes');
  });

  it('reports the build as 1, labelled with the app and the version', async () => {
    const worker = new Metrics('worker', '1.2.3');

    expect(
      valueOf(await worker.registry.metrics(), 'paperstack_build_info', {
        app: 'worker',
        version: '1.2.3',
      }),
    ).toBe(1);
  });

  it('counts requests by method, route pattern and status, with about 10 duration buckets', async () => {
    const { metrics, http } = apiMetrics();
    http.requestEnded('GET', '/api/v1/documents/:id', 200, 20);
    http.requestEnded('GET', '/api/v1/documents/:id', 200, 300);
    http.requestEnded('BREW', undefined, 404, 1);

    const text = await metrics.registry.metrics();
    const documents = { method: 'GET', route: '/api/v1/documents/:id' };
    expect(valueOf(text, 'paperstack_http_requests_total', { ...documents, status: '200' })).toBe(
      2,
    );
    expect(valueOf(text, 'paperstack_http_request_duration_seconds_count', documents)).toBe(2);
    expect(
      valueOf(text, 'paperstack_http_requests_total', {
        method: 'other',
        route: 'unmatched',
        status: '404',
      }),
    ).toBe(1);
    const buckets = seriesIn(text).filter(
      ({ name, labels }) =>
        name === 'paperstack_http_request_duration_seconds_bucket' &&
        labels.route === documents.route,
    );
    expect(buckets.length).toBeGreaterThanOrEqual(9);
    expect(buckets.length).toBeLessThanOrEqual(12);
  });

  it('reports the queue items, the oldest waits and the plugin job runs from one reading per scrape', async () => {
    const metrics = new Metrics('api', '1.2.3');
    let reads = 0;
    addQueueMetrics(metrics, () => {
      reads++;
      return Promise.resolve(work);
    });

    const text = await metrics.registry.metrics();
    expect(reads).toBe(1);
    const items = (queue: string, state: string) =>
      valueOf(text, 'paperstack_queue_items', { queue, state });
    expect([items('thumbnails', 'waiting'), items('thumbnails', 'running')]).toEqual([3, 1]);
    expect(items('thumbnails', 'failed')).toBe(2);
    expect([items('event-deliveries', 'waiting'), items('event-deliveries', 'failed')]).toEqual([
      4, 1,
    ]);
    expect(items('event-deliveries', 'running')).toBeUndefined();
    expect(valueOf(text, 'paperstack_queue_oldest_waiting_seconds', { queue: 'thumbnails' })).toBe(
      12.5,
    );
    expect(valueOf(text, 'paperstack_plugin_job_runs', { plugin: 'chores', state: 'failed' })).toBe(
      1,
    );
    expect(valueOf(text, 'paperstack_queue_server_up')).toBe(1);
    await metrics.registry.metrics();
    expect(reads).toBe(2);
  });

  it('keeps every series to the allowed labels, with no id and no real path', async () => {
    const { metrics, http } = apiMetrics();
    http.requestEnded('PATCH', '/api/v1/documents/:id', 403, 10);
    http.requestEnded('GET', undefined, 404, 10);

    expect(seriesProblems(await metrics.registry.metrics())).toEqual([]);
  });

  it('finds a label outside the allow-list, an id and a real path', async () => {
    const registry = new Registry();
    new Counter({
      name: 'paperstack_bad_total',
      help: 'Breaks every rule.',
      labelNames: ['userId', 'queue', 'route', 'plugin'],
      registers: [registry],
    }).inc({
      userId: 'someone',
      queue: 'c0ffee00-1234-4abc-8def-0123456789ab',
      route: '/api/v1/documents/:id/versions/2',
      plugin: '/home/ann',
    });

    expect(seriesProblems(await registry.metrics())).toEqual([
      'paperstack_bad_total: label userId is not allowed',
      'paperstack_bad_total: queue="c0ffee00-1234-4abc-8def-0123456789ab" holds an id',
      'paperstack_bad_total: route="/api/v1/documents/:id/versions/2" holds a real path',
      'paperstack_bad_total: plugin="/home/ann" holds a real path',
    ]);
  });
});
