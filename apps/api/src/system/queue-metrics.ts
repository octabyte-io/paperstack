import { Injectable } from '@nestjs/common';
import { Metrics } from '../metrics/metrics.js';
import { type InstallWork, SystemService } from './system.service.js';

/** The states a queue row counts, as the metrics label them. */
const rowStates = ['waiting', 'running', 'failed'] as const;

/**
 * Adds the api's queue metrics to `metrics` (ADR 0144): `paperstack_queue_items{queue, state}`,
 * `paperstack_queue_oldest_waiting_seconds{queue}`, `paperstack_plugin_job_runs{plugin, state}` and
 * `paperstack_queue_server_up`, each read through `read` on every scrape. The four share one
 * reading per scrape, so they always agree. A count that can't be read (the job queues while the
 * queue server is away, an event delivery's running) has no series.
 */
export function addQueueMetrics(metrics: Metrics, read: () => Promise<InstallWork>): void {
  let reading: Promise<InstallWork> | undefined;
  // A scrape asks every metric at once, so the four start while one reading is under way.
  const work = () =>
    (reading ??= read().finally(() => {
      reading = undefined;
    }));

  const items = metrics.gauge({
    name: 'paperstack_queue_items',
    help: 'Items of PaperStack’s own queues by state, as Settings → System shows them; failed ones are still kept.',
    labelNames: ['queue', 'state'],
    async collect() {
      const { queues } = await work();
      items.reset();
      for (const row of queues) {
        for (const state of rowStates) {
          const value = row[state];
          if (value !== null) items.set({ queue: row.queue, state }, value);
        }
      }
    },
  });
  const oldest = metrics.gauge({
    name: 'paperstack_queue_oldest_waiting_seconds',
    help: 'How long the oldest item still waiting in each of PaperStack’s own queues has waited; 0 while none waits.',
    labelNames: ['queue'],
    async collect() {
      const { oldestWaitingSeconds } = await work();
      oldest.reset();
      for (const [queue, seconds] of Object.entries(oldestWaitingSeconds)) {
        oldest.set({ queue }, seconds);
      }
    },
  });
  const runs = metrics.gauge({
    name: 'paperstack_plugin_job_runs',
    help: 'Job runs of each installed plugin with plugin jobs by state; failed ones finished with failures and are still kept.',
    labelNames: ['plugin', 'state'],
    async collect() {
      const { plugins } = await work();
      runs.reset();
      for (const plugin of plugins) {
        runs.set({ plugin: plugin.name, state: 'waiting' }, plugin.waiting);
        runs.set({ plugin: plugin.name, state: 'running' }, plugin.running);
        runs.set({ plugin: plugin.name, state: 'failed' }, plugin.endedWithFailures);
      }
    },
  });
  const up = metrics.gauge({
    name: 'paperstack_queue_server_up',
    help: '1 while the queue server (Valkey) can be reached, else 0.',
    labelNames: [],
    async collect() {
      const { queues } = await work();
      up.set(queues.some((row) => row.queue !== 'event-deliveries' && !row.reachable) ? 0 : 1);
    },
  });
}

/** The api's queue metrics, read through the same service as Settings → System's queue api. */
@Injectable()
export class QueueMetrics {
  constructor(metrics: Metrics, system: SystemService) {
    addQueueMetrics(metrics, () => system.ofInstall());
  }
}
