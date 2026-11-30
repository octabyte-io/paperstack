import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import { PLUGIN_HOOKS_REDIS_URL } from './plugin-hook-channel.js';

// Each plugin's own queue of job items (ADR 0080), `plugin-<name>`, never shared with core queues
// or another plugin (BullMQ refuses `:` in a queue name). PostgreSQL holds the runs and their
// items (ADR 0075); a queued job only says which run has an item to work on.

/**
 * What one job in a plugin's queue carries: the run with an item (or its listing step) to work on,
 * and how many tries of that item already failed (none when left out).
 */
export interface PluginJobItemWork {
  runId: string;
  tries?: number;
}

/** The name of plugin `name`'s queue. */
export const pluginQueueName = (name: string) => `plugin-${name}`;

/** Adds work to the plugins' queues, each made the first time it is needed. */
@Injectable()
export class PluginJobQueues implements OnModuleDestroy {
  private readonly logger = new Logger('Plugins');
  private readonly connection: Redis;
  private readonly queues = new Map<string, Queue<PluginJobItemWork>>();

  constructor(
    @Inject(PLUGIN_HOOKS_REDIS_URL) redisUrl: string,
    @Inject(QUEUE_PREFIX) private readonly prefix: string,
  ) {
    // Gives up after one reconnect attempt while Valkey is down, so a click never hangs on it.
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
    this.connection.on('error', () => undefined);
  }

  /**
   * Queues the next item of run `runId` on plugin `name`'s queue, or, given `retry`, the item
   * again after `retry.tries` failed tries, once `retry.waitMs` passed. Answers whether it was
   * queued: while Valkey can't be reached the run waits, saved, and the failure is only logged.
   */
  async add(
    name: string,
    runId: string,
    retry?: { tries: number; waitMs: number },
  ): Promise<boolean> {
    try {
      await this.queueOf(name).add('item', retry ? { runId, tries: retry.tries } : { runId }, {
        removeOnComplete: true,
        removeOnFail: 1000,
        delay: retry?.waitMs,
      });
      return true;
    } catch (error) {
      this.logger.error(`Could not queue job run ${runId} of plugin ${name}. ${String(error)}`);
      return false;
    }
  }

  /**
   * Lets at most `concurrency` jobs of plugin `name`'s queue be worked at once, counted across
   * every worker (BullMQ's per-queue cap, kept in Valkey). Throws while Valkey can't be reached.
   */
  async capAtOnce(name: string, concurrency: number): Promise<void> {
    await this.queueOf(name).setGlobalConcurrency(concurrency);
  }

  /**
   * The runs with work in plugin `name`'s queue: waiting, waiting out a retry's wait, or being
   * worked (a worker that stopped without finishing it gives it back once its lock runs out).
   * Throws while Valkey can't be reached.
   */
  async queuedRuns(name: string): Promise<Set<string>> {
    const jobs = await this.queueOf(name).getJobs(['waiting', 'delayed', 'prioritized', 'active']);
    return new Set(jobs.map((job) => job.data.runId));
  }

  /**
   * Queues again each of plugin `name`'s runs `runIds` with nothing in its queue, such as one that
   * waited while the plugin was held off; answers how many. While Valkey can't be reached none is,
   * and the failure is only logged: the worker puts them back once it reaches Valkey.
   */
  async putBack(name: string, runIds: readonly string[]): Promise<number> {
    if (runIds.length === 0) return 0;
    let queued: Set<string>;
    try {
      queued = await this.queuedRuns(name);
    } catch (error) {
      this.logger.error(`Could not queue the job runs of plugin ${name} again. ${String(error)}`);
      return 0;
    }
    let putBack = 0;
    for (const runId of runIds) {
      if (!queued.has(runId) && (await this.add(name, runId))) putBack += 1;
    }
    return putBack;
  }

  private queueOf(name: string): Queue<PluginJobItemWork> {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue<PluginJobItemWork>(pluginQueueName(name), {
        connection: this.connection,
        prefix: this.prefix,
      });
      queue.on('error', () => undefined);
      this.queues.set(name, queue);
    }
    return queue;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    this.connection.disconnect();
  }
}
