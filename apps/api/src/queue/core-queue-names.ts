/**
 * PaperStack's own kinds of background work, as everything outside names them: log lines, metrics,
 * error reports and Settings → System (ADR 0130, 0140, 0144). Making thumbnails, reading file text,
 * and delivering events to their handlers. (The queue server's own name for the file-text queue,
 * `texts`, stays inside.)
 */
export const coreQueueNames = ['thumbnails', 'file-texts', 'event-deliveries'] as const;

/** One of PaperStack's own kinds of background work. */
export type CoreQueueName = (typeof coreQueueNames)[number];

/** The kinds of background work kept as jobs on the queue server: thumbnails and file texts. */
export type JobQueueName = Exclude<CoreQueueName, 'event-deliveries'>;
