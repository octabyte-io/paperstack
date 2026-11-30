import { expect } from 'vitest';
import type { VersionJobKind } from '../queue/version-jobs.js';
import { addDocuments } from './documents.js';
import { failVersionJob, queueOfKind } from './failed-jobs.js';
import { putFailedFileText } from './file-texts.js';
import { failThumbnail } from './thumbnails.js';
import type { startUploadHarness } from './upload-harness.js';
import { openVersionQueue } from './version-queue.js';
import type { Call } from './walk-calls.js';
import { madeForTheWalk } from './walk-events.js';

// The recording walk's calls of Settings → System's Retry endpoints.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/**
 * A document whose version 1's `kind` job failed for good (its mark set too), alone in the
 * emptied job queues; answers the queue and the failed item to retry.
 */
const failedJob = (kind: VersionJobKind) => async (harness: Harness) => {
  for (const name of Object.values(queueOfKind)) {
    const queue = openVersionQueue(name, harness.queuePrefix);
    await queue.obliterate({ force: true });
    await queue.close();
  }
  const [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
  const [version] = await harness.sql(
    'select id::text from document_versions where document_id = $1',
    [documentId],
  );
  const versionId = String(version?.id);
  await failVersionJob(harness.queuePrefix, kind, versionId);
  if (kind === 'thumbnail') await failThumbnail(harness, documentId);
  else await putFailedFileText(harness.databaseUrl, versionId);
  return {
    queue: kind === 'thumbnail' ? 'thumbnails' : 'file-texts',
    item: `${kind}-${versionId}`,
  };
};

/**
 * An event of the organization (none sent it) whose delivery to the built-in `thumbnail` handler
 * failed; answers the queue and the failed item to retry.
 */
const failedDelivery = async (harness: Harness) => {
  const [event] = await harness.sql(
    `insert into events (name, version, happened_at, organization_id, doer_kind, subject_kind, subject_id, data, read_at, finished_at)
     values ('document.created', 1, now(), $1, 'system', 'document', gen_random_uuid()::text, '{}', now(), now())
     returning id::text, subject_id`,
    [harness.owner.organizationId],
  );
  const eventId = String(event?.id);
  madeForTheWalk(eventId);
  await harness.sql(
    `insert into event_done_marks (event_id, handler, subject_id, state, finished_at, last_error)
     values ($1, 'thumbnail', $2, 'failed', now(), 'It broke')`,
    [eventId, event?.subject_id],
  );
  return { queue: 'event-deliveries', item: `${eventId}:thumbnail` };
};

/** The Retry endpoints of Settings → System, each with what it needs. */
export const systemWalk: Record<string, Call | Call[]> = {
  'POST /api/v1/system/queues/:queue/failed/:item/retry': [
    { prepare: failedJob('thumbnail') },
    { prepare: failedJob('text') },
    { ready: failedDelivery },
  ],
  'POST /api/v1/system/queues/:queue/retry-failed': [
    {
      prepare: failedJob('thumbnail'),
      saved: async (harness) => {
        expect(await harness.sql('select details from audit_entries')).toEqual([
          { details: { queue: 'thumbnails', retried: 1, skipped: 0 } },
        ]);
      },
    },
    {
      ready: failedDelivery,
      saved: async (harness) => {
        expect(await harness.sql('select details from audit_entries')).toEqual([
          { details: { queue: 'event-deliveries', retried: 1, skipped: 0 } },
        ]);
      },
    },
  ],
};
