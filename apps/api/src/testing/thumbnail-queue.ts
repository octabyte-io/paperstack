import { THUMBNAIL_QUEUE } from '../thumbnails/thumbnail-jobs.js';
import { openVersionQueue, runVersionJob, type VersionQueue } from './version-queue.js';

/** The thumbnail queue as a test reads it. */
export type ThumbnailQueue = VersionQueue;

/** The thumbnail queue under a test api's key prefix, to read back the jobs it added. */
export function openThumbnailQueue(prefix: string): ThumbnailQueue {
  return openVersionQueue(THUMBNAIL_QUEUE, prefix);
}

/**
 * Adds the thumbnail job of a version, as the api would, and waits (up to about 15 seconds) until
 * the worker has finished it. Throws when the job failed.
 */
export function runThumbnailJob(queue: ThumbnailQueue, versionId: string): Promise<void> {
  return runVersionJob(queue, 'thumbnail', versionId);
}
