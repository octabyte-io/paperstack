import { Queue } from 'bullmq';
import {
  addVersionJob,
  type VersionJob,
  type VersionJobKind,
  versionJobId,
} from '../queue/version-jobs.js';
import { testRedisUrl } from './valkey.js';

/** A queue of version jobs (thumbnails, texts) as a test reads it. */
export type VersionQueue = Queue<VersionJob>;

/** The queue `name` under a test api's key prefix, to read back the jobs it added. */
export function openVersionQueue(name: string, prefix: string): VersionQueue {
  return new Queue<VersionJob>(name, { connection: { url: testRedisUrl() }, prefix });
}

/**
 * Adds a version's job of one kind, as the api would, and waits (up to about 15 seconds) until the
 * worker has finished it. Throws when the job failed.
 */
export async function runVersionJob(
  queue: VersionQueue,
  kind: VersionJobKind,
  versionId: string,
): Promise<void> {
  const jobId = versionJobId(kind, versionId);
  await addVersionJob(queue, kind, versionId);
  for (let tries = 0; tries < 300; tries++) {
    const state = await queue.getJobState(jobId);
    // Finished jobs are removed at once, so a finished job is no longer known.
    if (state === 'unknown') return;
    if (state === 'failed') {
      const job = await queue.getJob(jobId);
      throw new Error(`The ${kind} job failed: ${job?.failedReason ?? 'no reason'}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`The ${kind} job of version ${versionId} did not finish within 15 seconds.`);
}
