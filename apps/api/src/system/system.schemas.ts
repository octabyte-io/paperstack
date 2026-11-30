import { z } from 'zod';
import { eventSubjectKinds } from '../events/event-subject-kinds.js';
import { coreQueueNames } from '../queue/core-queue-names.js';

/** How much of one kind of PaperStack's own background work is waiting, running and failed now. */
export const CoreQueueRow = z
  .object({
    queue: z.enum(coreQueueNames).meta({ id: 'CoreQueue' }),
    /**
     * Whether its counts could be read: `false` for thumbnails and file texts while the queue
     * server can't be reached, its counts then empty; always `true` for event deliveries, which
     * are counted in the database.
     */
    reachable: z.boolean(),
    /**
     * Waiting to run: for thumbnails and file texts new jobs, catch-up jobs and jobs resting
     * before another try; for event deliveries those waiting for their first try or trying again.
     */
    waiting: z.number().int().nullable(),
    /** Running now; always empty for event deliveries, which have no such count. */
    running: z.number().int().nullable(),
    /**
     * Failed and still kept: jobs that used all 5 tries or gave up for good, or deliveries that
     * failed.
     */
    failed: z.number().int().nullable(),
  })
  .meta({ id: 'CoreQueueRow' });

export type CoreQueueRow = z.infer<typeof CoreQueueRow>;

/**
 * One installed plugin with plugin jobs in the caller's organization, and its job runs waiting,
 * running and ended with failures (still kept). Its fixed `name` opens its Jobs section in
 * Settings → Plugins, where its runs are retried.
 */
const PluginQueueRow = z
  .object({
    name: z.string(),
    displayName: z.string(),
    waiting: z.number().int(),
    running: z.number().int(),
    /** Its runs that finished with failures, still kept. */
    endedWithFailures: z.number().int(),
    /**
     * `on` while it runs; `off` while it is turned off; `held_off` while it is on but something
     * holds it off (its folder, an empty required setting, a plugin it needs), so its runs don't
     * move.
     */
    standing: z.enum(['on', 'off', 'held_off']).meta({ id: 'PluginQueueStanding' }),
  })
  .meta({ id: 'PluginQueueRow' });

/** Whether web, the api and the worker send error reports (`SENTRY_DSN` is set), and to which tracker host. */
const ErrorReportsFacts = z
  .object({
    on: z.boolean(),
    /** The tracker's host (with its port, if any) the reports go to; empty while off. */
    host: z.string().nullable(),
  })
  .meta({ id: 'ErrorReportsFacts' });

/** Whether the api and the worker serve metrics (`METRICS_PORT` is set), and on which port. */
const MetricsFacts = z
  .object({
    on: z.boolean(),
    /** The port metrics are served on inside the api's and the worker's containers; empty while off. */
    port: z.number().int().nullable(),
  })
  .meta({ id: 'MetricsFacts' });

/** The background work of the install right now, as Settings → System shows it. */
export const SystemQueues = z
  .object({
    /** Thumbnails, file texts and event deliveries, in that order. */
    queues: z.array(CoreQueueRow),
    /** Each installed plugin with at least one plugin job, by display name. */
    plugins: z.array(PluginQueueRow),
    errorReports: ErrorReportsFacts,
    metrics: MetricsFacts,
  })
  .meta({ id: 'SystemQueues' });

export type SystemQueues = z.infer<typeof SystemQueues>;

/** The queue a failed-items call is about. */
export const FailedQueueParams = z.strictObject({
  // Every core queue: thumbnails and file texts, whose failed jobs the queue server keeps 30 days,
  // and event deliveries, whose failed lines are kept with their event (ADR 0049).
  queue: z.enum(coreQueueNames).meta({ id: 'RetryableQueue' }),
});

export type FailedQueueParams = z.infer<typeof FailedQueueParams>;

/** The failed item a Retry is about, in its queue. */
export const FailedQueueItemParams = FailedQueueParams.extend({
  // No format check: anything that isn't a failed item of the queue is no longer failed.
  item: z.string(),
});

export type FailedQueueItemParams = z.infer<typeof FailedQueueItemParams>;

/** One failed thumbnail or file-text job still kept, about one version of a document. */
const FailedJobItem = z
  .object({
    kind: z.literal('job'),
    /** The job's id, which a Retry names. */
    id: z.string(),
    documentId: z.uuid(),
    /** The document's title now. */
    title: z.string(),
    /** The version's number, from 1. */
    version: z.number().int(),
    /** The error of its last try, raw. */
    reason: z.string(),
    /** How many tries it made. */
    tries: z.number().int(),
    failedAt: z.iso.datetime(),
    /**
     * Whether the version gave up for good (its thumbnail or file text marked failed); a Retry
     * clears that first.
     */
    gaveUp: z.boolean(),
  })
  .meta({ id: 'FailedJobItem' });

/** One handler's failed delivery of one event, kept with its event. */
const FailedDeliveryItem = z
  .object({
    kind: z.literal('delivery'),
    /** `<event id>:<handler>`, which a Retry names. */
    id: z.string(),
    eventId: z.uuid(),
    /** The event's name, such as `document.updated`. */
    event: z.string(),
    /** The handler's fixed name: a built-in one such as `thumbnail`, or `plugin:<name>`. */
    handler: z.string(),
    /** The plugin's display name for a plugin's handler; empty for a built-in one. */
    pluginDisplayName: z.string().nullable(),
    /** What the event is about, such as `document` or `folder`. */
    subjectKind: z.enum(eventSubjectKinds).meta({ id: 'EventSubjectKind' }),
    /** The document it is about while that is still there; empty for any other event. */
    documentId: z.uuid().nullable(),
    /** That document's title now; empty when there is no such document. */
    title: z.string().nullable(),
    /** The error of its last try, raw. */
    reason: z.string(),
    /** How many tries it made. */
    tries: z.number().int(),
    failedAt: z.iso.datetime(),
    /** Whether the handler gave up (a plugin's `GiveUp`), failing it at once. */
    gaveUp: z.boolean(),
  })
  .meta({ id: 'FailedDeliveryItem' });

export type FailedDeliveryItem = z.infer<typeof FailedDeliveryItem>;

/** One failed item: a thumbnail or file-text job, or an event delivery. */
export const FailedQueueItem = z
  .discriminatedUnion('kind', [FailedJobItem, FailedDeliveryItem])
  .meta({ id: 'FailedQueueItem' });

export type FailedQueueItem = z.infer<typeof FailedQueueItem>;

/**
 * One page of a queue's failed items, newest first; `nextCursor` is `null` on the last page, and
 * `total` counts them all.
 */
export const FailedQueueItemPage = z
  .object({
    items: z.array(FailedQueueItem),
    nextCursor: z.string().nullable(),
    total: z.number().int(),
  })
  .meta({ id: 'FailedQueueItemPage' });

export type FailedQueueItemPage = z.infer<typeof FailedQueueItemPage>;

/**
 * What "Retry all failed" did: how many it retried, and how many it skipped (no longer failed, or
 * a delivery for a plugin that isn't on).
 */
export const RetriedFailed = z
  .object({ retried: z.number().int(), skipped: z.number().int() })
  .meta({ id: 'RetriedFailed' });

export type RetriedFailed = z.infer<typeof RetriedFailed>;
