import { runApiAction } from '@/components/api-action';
import type { components } from '@/lib/api/schema.gen';
import { formatNumber } from '@/number-format';

// A core queue's failed items on Settings → System, in the floating panel from the right (ADR
// 0140): listed newest first a page at a time, retried one at a time or all at once. The api has
// the last word: an item retried by someone else meanwhile answers "no longer failed".

/** A queue whose failed items can be listed and retried: thumbnails, file texts or event deliveries. */
export type RetryableQueue = components['schemas']['RetryableQueue'];

/** One failed item, as the api answers it: a thumbnail or file-text job, or an event delivery. */
export type FailedQueueItem = components['schemas']['FailedQueueItem'];

/** One failed thumbnail or file-text job. */
export type FailedJobItem = components['schemas']['FailedJobItem'];

/** One handler's failed delivery of one event. */
export type FailedDeliveryItem = components['schemas']['FailedDeliveryItem'];

/** One page of a queue's failed items, newest first, with how many there are in all. */
export type FailedQueueItemPage = components['schemas']['FailedQueueItemPage'];

/** Whether failed items of `queue` can be opened on Settings → System. */
export const isRetryable = (queue: string): queue is RetryableQueue =>
  queue === 'thumbnails' || queue === 'file-texts' || queue === 'event-deliveries';

/** Why a call about failed items didn't work: the queue server is away, or anything else. */
export type FailedItemsTrouble = 'unreachable' | 'failed';

const troubleOf = (status: number): FailedItemsTrouble =>
  status === 503 ? 'unreachable' : 'failed';

/** The page of `queue`'s failed items after `cursor` (the first page without one), or why not. */
export function loadFailedItems(
  queue: RetryableQueue,
  cursor?: string,
): Promise<FailedQueueItemPage | FailedItemsTrouble> {
  return runApiAction(
    (api) =>
      api.GET('/api/v1/system/queues/{queue}/failed', {
        params: { path: { queue }, query: cursor === undefined ? {} : { cursor } },
      }),
    (status, body) => (status === 200 ? (body as FailedQueueItemPage) : troubleOf(status)),
  );
}

/** A plugin a failed delivery is for, which isn't on, so the delivery can't be retried. */
export type StoppedPlugin = components['schemas']['StoppedPlugin'];

/**
 * How one Retry ended: retried, someone else's retry first ("no longer failed"), refused because
 * the delivery's plugin isn't on, or trouble.
 */
export type RetryOutcome =
  'retried' | 'no-longer-failed' | { pluginOff: StoppedPlugin } | FailedItemsTrouble;

/** Retries the failed item `id` of `queue`. */
export function retryFailedItem(queue: RetryableQueue, id: string): Promise<RetryOutcome> {
  return runApiAction(
    (api) =>
      api.POST('/api/v1/system/queues/{queue}/failed/{item}/retry', {
        params: { path: { queue, item: id } },
      }),
    (status, body): RetryOutcome => {
      if (status === 204) return 'retried';
      if (status !== 409) return troubleOf(status);
      const { code, plugin } = (body ?? {}) as { code?: string; plugin?: StoppedPlugin };
      return code === 'delivery_plugin_off' && plugin ? { pluginOff: plugin } : 'no-longer-failed';
    },
  );
}

/** What "Retry all failed" did: how many it retried and skipped. */
export type RetriedFailed = components['schemas']['RetriedFailed'];

/** Retries every failed item of `queue`. */
export function retryAllFailed(queue: RetryableQueue): Promise<RetriedFailed | FailedItemsTrouble> {
  return runApiAction(
    (api) =>
      api.POST('/api/v1/system/queues/{queue}/retry-failed', { params: { path: { queue } } }),
    (status, body) => (status === 200 ? (body as RetriedFailed) : troubleOf(status)),
  );
}

/** The panel's count line: "3 failed, newest first". */
export const failedCountLine = (total: number) => `${formatNumber(total)} failed, newest first`;

const triesWords = (tries: number) => `${formatNumber(tries)} ${tries === 1 ? 'try' : 'tries'}`;

/** PaperStack's own handlers, in words; a plugin's is named by its display name. */
const builtInHandlerWords: Record<string, string> = {
  thumbnail: 'Thumbnails',
  'search-text': 'Reading file text',
};

/** Who a failed delivery is for: its plugin's display name, or PaperStack's own handler in words. */
const handlerWords = ({ handler, pluginDisplayName }: FailedDeliveryItem) =>
  pluginDisplayName ?? builtInHandlerWords[handler] ?? handler;

/** What an event is about when it is no document still there, by the kind of thing. */
const aboutWords: Record<FailedDeliveryItem['subjectKind'], string> = {
  document: 'A document no longer here',
  folder: 'A folder',
  tag: 'A tag',
  field: 'A field',
  option: 'A field option',
  invite: 'An invite',
  membership: 'A person',
  organization: 'The organization',
  plugin: 'A plugin',
};

/** An item's heading: its document's title, or what its event is about. */
export const itemHeading = (item: FailedQueueItem) =>
  item.title ?? (item.kind === 'delivery' ? aboutWords[item.subjectKind] : '');

/**
 * An item's line under its heading, before when it failed: "Version v2 · 5 tries" for a job, "For
 * Auto-tag · document.updated · 5 tries" for a delivery.
 */
export const itemFacts = (item: FailedQueueItem) =>
  item.kind === 'job'
    ? `Version v${String(item.version)} · ${triesWords(item.tries)}`
    : `For ${handlerWords(item)} · ${item.event} · ${triesWords(item.tries)}`;

/** The toast after one Retry: `Retrying "Invoice March"`. */
export const retryingToast = (item: FailedQueueItem) => `Retrying “${itemHeading(item)}”`;

/** The toast when a delivery's Retry is refused: "Can't retry: Auto-tag is off". */
export const pluginOffToast = ({ displayName, standing }: StoppedPlugin) =>
  `Can’t retry: ${displayName} is ${standing === 'held_off' ? 'held off' : 'off'}`;

/** The panel's line under its list: how long failed items are kept, and what Retry does. */
export const keptLine = (queue: RetryableQueue) =>
  queue === 'event-deliveries'
    ? 'Failed items are kept 30 days, then cleaned up. Retry gives an item 5 fresh tries and clears “gave up”; a retried delivery may arrive after newer events.'
    : 'Failed items are kept 30 days, then cleaned up. Retry gives an item 5 fresh tries and clears “gave up”.';

/** What "Retry all" asks under its question. */
export const retryAllHelp = (queue: RetryableQueue) =>
  queue === 'event-deliveries'
    ? 'Each gets 5 fresh tries, and any “gave up” mark is cleared. Deliveries for a plugin that is off or held off are skipped.'
    : 'Each gets 5 fresh tries, and any “gave up” mark is cleared.';

/** The question before "Retry all": "Retry 12 failed?". */
export const retryAllQuestion = (total: number) => `Retry ${formatNumber(total)} failed?`;

/** The toast after "Retry all": "Retried 11, skipped 1". */
export const retriedAllToast = ({ retried, skipped }: RetriedFailed) =>
  `Retried ${formatNumber(retried)}, skipped ${formatNumber(skipped)}`;
