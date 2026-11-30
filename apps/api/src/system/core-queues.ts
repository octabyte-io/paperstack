import { HttpStatus, Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { ProblemException } from '../api-pattern/problem.js';
import { CountStore } from '../counts/count-store.js';
import { TEXT_QUEUE } from '../file-texts/text-jobs.js';
import type { JobQueueName } from '../queue/core-queue-names.js';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import type { VersionJob, VersionJobKind } from '../queue/version-jobs.js';
import { THUMBNAIL_QUEUE } from '../thumbnails/thumbnail-jobs.js';

/** Injection token of the queue server's address, for the api's own connection to the job queues. */
export const SYSTEM_QUEUE_REDIS_URL = Symbol('SystemQueueRedisUrl');

/** The kind of version job each job queue holds, the start of its job ids. */
export const kindOfQueue: Record<JobQueueName, VersionJobKind> = {
  thumbnails: 'thumbnail',
  'file-texts': 'text',
};

/** How many jobs of one queue wait, run and failed; nothing while the queue server is away. */
export type JobCounts = { waiting: number; running: number; failed: number } | undefined;

/** One failed job still kept, by when it failed (milliseconds since 1970). */
export interface FailedJobMark {
  id: string;
  failedAt: number;
}

/** What a failed job says about its last try. */
export interface FailedJobFacts {
  /** The error of its last try. */
  reason: string;
  /** How many tries it made. */
  tries: number;
}

/** How long a read of the queue server may take before it counts as away. */
const readTimeoutMs = 2000;

/** BullMQ's states a job waits in: new, a catch-up's (prioritized), or resting before a try. */
const waitingStates = ['waiting', 'prioritized', 'delayed'] as const;

/** The refusal while the queue server can't be reached. */
const queueServerUnreachable = () =>
  new ProblemException(
    HttpStatus.SERVICE_UNAVAILABLE,
    'queue_server_unreachable',
    'The queue server can’t be reached, so failed thumbnails and file texts can’t be listed or retried. Check that the valkey container is running.',
  );

/**
 * The api's own reading of the thumbnail and file-text queues (the worker adds and works their
 * jobs), and its Retry of their failed jobs (ADR 0140). It never waits for a queue server that is
 * away: it asks whether Valkey answers first (the counts and the queue share it), and a read that
 * still takes too long counts as away too.
 */
@Injectable()
export class CoreQueues implements OnModuleDestroy {
  private readonly connection: Redis;
  private readonly queues: Record<JobQueueName, Queue<VersionJob>>;

  constructor(
    @Inject(SYSTEM_QUEUE_REDIS_URL) redisUrl: string,
    @Inject(QUEUE_PREFIX) prefix: string,
    private readonly valkey: CountStore,
  ) {
    // Gives up after one reconnect attempt while Valkey is down, so a read never hangs on it.
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
    this.connection.on('error', () => undefined);
    const open = (name: string) => {
      const queue = new Queue<VersionJob>(name, { connection: this.connection, prefix });
      queue.on('error', () => undefined);
      return queue;
    };
    this.queues = { thumbnails: open(THUMBNAIL_QUEUE), 'file-texts': open(TEXT_QUEUE) };
  }

  /** How many jobs of `queue` wait, run and failed (kept) now; nothing while Valkey is away. */
  async counts(queue: JobQueueName): Promise<JobCounts> {
    const counts = await this.read(() =>
      this.queues[queue].getJobCounts(...waitingStates, 'active', 'failed'),
    );
    if (!counts) return undefined;
    const of = (state: string) => counts[state] ?? 0;
    return {
      waiting: waitingStates.reduce((sum, state) => sum + of(state), 0),
      running: of('active'),
      failed: of('failed'),
    };
  }

  /**
   * When the oldest job still waiting in `queue` was added (milliseconds since 1970): the first
   * in line of each waiting state, new, catch-up or resting. Null while none waits; nothing while
   * Valkey is away.
   */
  async oldestWaitingAt(queue: JobQueueName): Promise<number | null | undefined> {
    const firsts = await this.read(() =>
      Promise.all(waitingStates.map((state) => this.queues[queue].getJobs([state], 0, 0, true))),
    );
    if (!firsts) return undefined;
    const added = firsts.flat().map((job) => job.timestamp);
    return added.length === 0 ? null : Math.min(...added);
  }

  /**
   * Every failed job of `queue` still kept, newest first (two failed at one moment by id, last
   * first). Throws `503 queue_server_unreachable` while Valkey is away.
   */
  async failed(queue: JobQueueName): Promise<FailedJobMark[]> {
    const failedKey = this.queues[queue].toKey('failed');
    const flat = await this.mustRead(() =>
      this.connection.zrevrange(failedKey, 0, -1, 'WITHSCORES'),
    );
    const marks: FailedJobMark[] = [];
    for (let at = 0; at < flat.length; at += 2) {
      marks.push({ id: String(flat[at]), failedAt: Number(flat[at + 1]) });
    }
    return marks;
  }

  /**
   * The last try's error and the tries of each of the failed jobs `ids` of `queue`, by id; a job
   * no longer failed is left out. Throws `503 queue_server_unreachable` while Valkey is away.
   */
  async factsOf(queue: JobQueueName, ids: string[]): Promise<Map<string, FailedJobFacts>> {
    const jobs = await this.mustRead(() =>
      Promise.all(ids.map((id) => this.queues[queue].getJob(id))),
    );
    return new Map(
      jobs.flatMap((job) =>
        job?.id && job.finishedOn !== undefined
          ? [[job.id, { reason: job.failedReason, tries: job.attemptsMade }] as const]
          : [],
      ),
    );
  }

  /** Whether job `id` of `queue` is failed now. Throws `503 queue_server_unreachable` while Valkey is away. */
  async isFailed(queue: JobQueueName, id: string): Promise<boolean> {
    return (await this.mustRead(() => this.queues[queue].getJobState(id))) === 'failed';
  }

  /**
   * Puts the failed job `id` of `queue` back to waiting with 5 fresh tries (its tries made start
   * again from none). Answers false when it is not failed (any more); throws `503
   * queue_server_unreachable` while Valkey is away.
   */
  async retry(queue: JobQueueName, id: string): Promise<boolean> {
    const job = await this.mustRead(() => this.queues[queue].getJob(id));
    if (!job) return false;
    try {
      await job.retry('failed', { resetAttemptsMade: true, resetAttemptsStarted: true });
      return true;
    } catch {
      if (!(await this.valkey.isReachable())) throw queueServerUnreachable();
      // BullMQ refuses a job no longer in the failed state (retried by someone else meanwhile).
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(Object.values(this.queues).map((queue) => queue.close()));
    this.connection.disconnect();
  }

  /** What `reading` answers, or `503 queue_server_unreachable` while Valkey is away. */
  private async mustRead<T>(reading: () => Promise<T>): Promise<T> {
    const answer = await this.read(reading);
    if (answer === undefined) throw queueServerUnreachable();
    return answer;
  }

  /** What `reading` answers, or nothing while Valkey is away or it takes too long. */
  private async read<T>(reading: () => Promise<T>): Promise<T | undefined> {
    if (!(await this.valkey.isReachable())) return undefined;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((settled) => {
      timer = setTimeout(() => {
        settled(undefined);
      }, readTimeoutMs);
    });
    try {
      return await Promise.race([reading(), late]);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }
}
