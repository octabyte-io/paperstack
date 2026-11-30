import { askAsVisitor } from '@/ask-as-visitor';
import type { components } from '@/lib/api/schema.gen';
import type { LoadRefusal } from '@/page-load';
import { coreQueueWords, pluginJobsHref } from '@/queue-words';
import { type StackStatus, stackProblem } from '@/stack-status';

/** The install's background work right now, as the api answers it for Settings → System. */
export type SystemQueues = components['schemas']['SystemQueues'];

/** One of PaperStack's own queues: thumbnails, file texts or event deliveries. */
export type CoreQueueRow = components['schemas']['CoreQueueRow'];

/** One installed plugin with plugin jobs, and its job runs. */
export type PluginQueueRow = components['schemas']['PluginQueueRow'];

/**
 * Asks the api, as the visitor, for the install's background work; or why not, as
 * {@link askAsVisitor} says (`'not-allowed'` for a role without `system.view`).
 */
export function loadSystemQueues(): Promise<SystemQueues | LoadRefusal> {
  return askAsVisitor((api, init) => api.GET('/api/v1/system/queues', init));
}

/**
 * One line of the "things need you" box: a health problem in words, a core queue's failures (with
 * "See and retry") or a plugin's runs that ended with failures (with "Open its Jobs").
 */
export type ThingThatNeedsYou =
  | { kind: 'health'; text: string }
  | { kind: 'failed'; queue: CoreQueueRow['queue']; text: string }
  | { kind: 'plugin'; href: string; text: string };

const plural = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`;

/**
 * Everything wrong on Settings → System, one sentence each: the stack's problem first, then each
 * core queue with failed items, then each plugin with runs that ended with failures. Empty when
 * nothing is wrong, so the box isn't shown.
 */
export function thingsThatNeedYou(stack: StackStatus, queues: SystemQueues): ThingThatNeedsYou[] {
  const problem = stackProblem(stack);
  return [
    ...(problem ? [{ kind: 'health' as const, text: problem }] : []),
    ...queues.queues.flatMap(({ queue, reachable, failed }) =>
      reachable && failed
        ? [
            {
              kind: 'failed' as const,
              queue,
              text: `${String(failed)} failed in ${coreQueueWords[queue].name}`,
            },
          ]
        : [],
    ),
    ...queues.plugins.flatMap(({ name, displayName, endedWithFailures }) =>
      endedWithFailures > 0
        ? [
            {
              kind: 'plugin' as const,
              href: pluginJobsHref(name),
              text: `${displayName}: ${plural(endedWithFailures, 'job run', 'job runs')} ended with failures`,
            },
          ]
        : [],
    ),
  ];
}
