import { UnrecoverableError, Worker } from 'bullmq';
import { addVersionJob, type VersionJobKind, versionJobId } from '../queue/version-jobs.js';
import { TEXT_QUEUE } from '../file-texts/text-jobs.js';
import { THUMBNAIL_QUEUE } from '../thumbnails/thumbnail-jobs.js';
import { openVersionQueue } from './version-queue.js';
import { testRedisUrl } from './valkey.js';

/** The queue each kind of version job is added to. */
export const queueOfKind: Record<VersionJobKind, string> = {
  thumbnail: THUMBNAIL_QUEUE,
  text: TEXT_QUEUE,
};

/**
 * Leaves the `kind` job of version `versionId` failed in its queue under `prefix`, as the worker
 * would: added as the api adds it (5 tries), taken, and failed with `reason` after `tries` tries
 * (1, as when it gave up for good, unless given; 5 as when its last try failed). Only that job may
 * be waiting in the queue meanwhile, as the next one taken is the one failed.
 */
export async function failVersionJob(
  prefix: string,
  kind: VersionJobKind,
  versionId: string,
  { reason = 'Could not draw the page', tries = 1 } = {},
): Promise<void> {
  const name = queueOfKind[kind];
  const queue = openVersionQueue(name, prefix);
  const worker = new Worker(name, null, {
    connection: { url: testRedisUrl() },
    prefix,
    autorun: false,
  });
  try {
    await addVersionJob(queue, kind, versionId);
    const job = await worker.getNextJob('test');
    const id = versionJobId(kind, versionId);
    if (job.id !== id) throw new Error(`Another job than ${id} was waiting`);
    await job.moveToFailed(new UnrecoverableError(reason), 'test');
    // The tries the worker would have made (BullMQ keeps them as `atm`).
    await (await queue.backend.client).hset(queue.toKey(id), { atm: tries });
  } finally {
    await worker.close(true);
    await queue.close();
  }
}
