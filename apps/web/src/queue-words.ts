import type { components } from '@/lib/api/schema.gen';
import { pluginPageAddress } from '@/plugin-list';

// Words and links of Settings → System safe in the browser too (`system-queues.ts` asks the api
// as the visitor, on the server only).

/** One of PaperStack's own queues: thumbnails, file texts or event deliveries. */
export type CoreQueue = components['schemas']['CoreQueue'];

/**
 * What each of PaperStack's own queues is called (on Settings → System, its failed-items panel
 * and the audit log), and its one-line help.
 */
export const coreQueueWords: Record<CoreQueue, { name: string; help: string }> = {
  thumbnails: { name: 'Thumbnails', help: 'Makes the small pictures of each page.' },
  'file-texts': {
    name: 'Reading file text',
    help: 'Reads the words in each file so search can find them.',
  },
  'event-deliveries': {
    name: 'Event deliveries',
    help: 'Tells plugins and PaperStack’s own handlers what happened to documents.',
  },
};

/** A stored queue name in words, or nothing for a name that isn't one of PaperStack's queues. */
export const queueName = (queue: string): string | undefined =>
  Object.hasOwn(coreQueueWords, queue) ? coreQueueWords[queue as CoreQueue].name : undefined;

/** Where a plugin's jobs are: the Commands & jobs tab of its page in Settings → Plugins. */
export const pluginJobsHref = (name: string) => pluginPageAddress(name, { tab: 'jobs' });
