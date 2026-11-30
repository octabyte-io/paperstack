import type { JobsOptions, Queue } from 'bullmq';
import { currentRequestContext } from '../logging/request-context.js';
import type { JobQueueName } from './core-queue-names.js';
import type { QueueOutageLog } from './queue.module.js';

/**
 * One background job about one version (its thumbnail, its file text): the version, and nothing
 * else (the worker reads the rest), but the id of the request it was queued in, which its lines
 * carry (ADR 0130); none for a catch-up's.
 */
export interface VersionJob {
  versionId: string;
  requestId?: string;
}

/** What a kind of version job is called: `thumbnail` or `text`, the start of its job ids. */
export type VersionJobKind = 'thumbnail' | 'text';

/** The priority of catch-up jobs: behind every fresh upload's job, which has none. */
const catchUpPriority = 10;

/** The id of a version's job of one kind, so a version is never queued twice for it. */
export function versionJobId(kind: VersionJobKind, versionId: string): string {
  return `${kind}-${versionId}`;
}

/** The backoff type of a kind's jobs, whose waits its worker works out (see `VersionWorker`). */
function retryBackoff(kind: VersionJobKind): string {
  return `${kind}-retry`;
}

/**
 * How every version job is added: as `<kind>-<versionId>`, so a version is never queued twice,
 * tried 5 times in all with the worker's growing waits between tries. A job with a `priority` (any
 * number from 1; the catch-up's is 10) waits behind every job without one (a fresh upload's).
 */
function versionJobOptions(
  kind: VersionJobKind,
  versionId: string,
  priority?: number,
): JobsOptions {
  return {
    jobId: versionJobId(kind, versionId),
    attempts: 5,
    backoff: { type: retryBackoff(kind) },
    ...(priority === undefined ? {} : { priority }),
  };
}

/**
 * Adds a version's job of one kind to `queue`: a fresh upload's, carrying the id of the request
 * running now when there is one, or with `behindUploads` the catch-up's, which waits behind every
 * fresh upload's and has none. A version already queued keeps its job, and so its first id.
 */
export async function addVersionJob(
  queue: Queue<VersionJob>,
  kind: VersionJobKind,
  versionId: string,
  behindUploads = false,
): Promise<void> {
  const requestId = behindUploads ? undefined : currentRequestContext()?.requestId;
  await queue.add(
    kind,
    { versionId, ...(requestId && { requestId }) },
    versionJobOptions(kind, versionId, behindUploads ? catchUpPriority : undefined),
  );
}

/**
 * How the log (and the metrics) name one kind of version job, wherever it is added, taken or
 * caught up on.
 */
export interface VersionJobNames {
  /** The log's context, such as `Thumbnails`. */
  logContext: string;
  /** What the job does to a version, as in "Could not make the thumbnail of version …". */
  task: string;
  /** The queue as lines, metrics and reports name it, such as `file-texts` (ADR 0144). */
  queue: JobQueueName;
}

/** What a kind of version job is for. */
export interface VersionJobPurpose {
  kind: VersionJobKind;
  /** Whether a version of this stored type gets the job at all. */
  appliesTo: (mimeType: string) => boolean;
}

/**
 * Adds one kind of version job to its queue: a just-saved version's, as its handler hears of it
 * (see `VersionJobHandler`), and the catch-up's.
 */
export class VersionJobs {
  /** Whether the queue has reached its server since the app started; adding waits for nothing. */
  private connected = false;
  /** Resolves once the queue has first reached its server, however long it is down at boot. */
  readonly reached: Promise<void>;

  constructor(
    private readonly queue: Queue<VersionJob>,
    private readonly outages: QueueOutageLog,
    private readonly purpose: VersionJobPurpose,
  ) {
    queue.on('error', (error) => {
      outages.lost(error);
    });
    this.reached = queue.waitUntilReady().then(() => {
      this.connected = true;
    });
    this.reached.catch(() => undefined);
  }

  /** Whether the queue has reached its server since the app started. */
  get isReached(): boolean {
    return this.connected;
  }

  /**
   * Queues the job of a just-saved version as a fresh one, ahead of the catch-up's, if its stored
   * type gets one. The job id is `<kind>-<versionId>`, so a version with a job already keeps that
   * one. Throws when the queue can't be reached.
   */
  async add(version: { id: string; mimeType: string }): Promise<void> {
    if (!this.purpose.appliesTo(version.mimeType)) return;
    if (!this.connected) throw new Error('The queue server has not been reached yet.');
    await addVersionJob(this.queue, this.purpose.kind, version.id);
    this.outages.back();
  }

  /**
   * Queues a version's job behind every fresh upload's, unless it has one already (waiting, or
   * failed and still kept). Answers whether it queued one; throws when the queue can't be reached.
   */
  async addBehindUploads(versionId: string): Promise<boolean> {
    const { kind } = this.purpose;
    if (await this.queue.getJob(versionJobId(kind, versionId))) return false;
    await addVersionJob(this.queue, kind, versionId, true);
    return true;
  }
}
