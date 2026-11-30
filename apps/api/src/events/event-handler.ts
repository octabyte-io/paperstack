import type { Transaction } from '../database/database.js';
import { type EventName, eventNames, type StoredEvent } from './event-shapes.js';

/** The start of a plugin's handler name, `plugin:<name>` (ADR 0067). */
const pluginPrefix = 'plugin:';

/** The handler name of plugin `name` (ADR 0067); its process logs under it too. */
export const pluginHandlerName = (name: string) => `${pluginPrefix}${name}`;

/** The plugin whose handler is `handler`, or `undefined` for a built-in handler. */
export const pluginOfHandler = (handler: string): string | undefined =>
  handler.startsWith(pluginPrefix) ? handler.slice(pluginPrefix.length) : undefined;

/** What a handler is given besides the event: nothing yet, kept so later needs fit the same call. */
type HandlerContext = Record<string, never>;

/** A new event as a handler choosing which to hear sees it. */
export interface NewEvent {
  id: string;
  name: string;
  organizationId: string;
  happenedAt: Date;
  /** Whether plugins may hear it, as judged right after the change. */
  pluginsMaySee: boolean;
  /** The plugin that did it; `null` for any other doer. */
  doerPluginName: string | null;
}

/**
 * Whether a handler hears an event it wants: `on` makes it a done mark waiting for its first try;
 * `held_off` one dropped at once (its plugin is on but can't run here).
 */
export type Hearing = 'on' | 'held_off';

/**
 * Thrown by a handler to fail an event at once, with no more tries (a plugin's `GiveUp`):
 * `message` says why.
 */
export class HandlerGaveUp extends Error {}

/**
 * Something in PaperStack that reacts to events (see the ADR on handlers being listed by hand): a
 * small class with a fixed name, never renamed once shipped, the exact event names it wants (a
 * typo doesn't build), and `handle`. Finishing means done for this handler; throwing is a failed
 * try. Delivery is at least once, so handling the same event twice must be safe.
 */
export interface EventHandler<Wants extends EventName = EventName> {
  /** Lowercase letters and dashes, such as `search-text`; `plugin:<name>` is kept for plugins. */
  readonly name: string;
  readonly wants: readonly Wants[];
  handle(event: StoredEvent<Wants>, context: HandlerContext): Promise<void>;
  /**
   * The version of event `name` it hears (see the ADR on each plugin naming the version it
   * wants): a plugin's is the one its manifest names, read as each event is delivered. Without it,
   * or answering `undefined`, it hears each event's newest version, as built-in handlers do.
   */
  versionOf?(name: string): number | undefined;
  /**
   * Whether `handle` keeps a time limit of its own (a plugin's, ADR 0078: its signal, then a grace
   * before its process is stopped) and always settles by its end, a failed try once past it. Delivery
   * then sets none, so a line stays taken until the call has really ended.
   */
  readonly limitsItsTries?: boolean;
  /** The plugin it is (its name and version), for a plugin's handler; reports name it (ADR 0127). */
  readonly plugin?: { name: string; version: string };
  /**
   * Which of `wanted` (new events of names it wants) it hears, by event id, read in `tx`: an event
   * left out gets no done mark. Without it, a handler hears every event it wants. Asked again,
   * for the one event, after a failed try: one no longer heard is dropped instead of tried again.
   */
  hearing?(tx: Transaction, wanted: readonly NewEvent[]): Promise<ReadonlyMap<string, Hearing>>;
}

/**
 * Injection token of the worker's handlers: the hand-kept list in the worker's module. Tests swap
 * in stand-ins (see `startTestWorker` in `src/testing/`).
 */
export const EVENT_HANDLERS = Symbol('EventHandlers');

const handlerName = /^([a-z]+(-[a-z]+)*|plugin:[a-z][a-z0-9]*(-[a-z0-9]+)*)$/;

/**
 * Checks the handler list once, as the worker starts: throws, naming every problem, when two
 * handlers share a name, a name is neither lowercase letters and dashes nor `plugin:<name>`, or a
 * handler wants an event name that doesn't exist.
 */
export function checkHandlers(handlers: readonly EventHandler[]): void {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const { name, wants } of handlers) {
    if (seen.has(name)) problems.push(`two handlers are named "${name}"`);
    seen.add(name);
    if (!handlerName.test(name)) {
      problems.push(
        `the handler name "${name}" is neither lowercase letters and dashes nor plugin:<name>`,
      );
    }
    for (const wanted of wants) {
      if (!eventNames.includes(wanted)) {
        problems.push(`the handler "${name}" wants "${wanted}", which is no event`);
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(`The worker can't start: ${problems.join('; ')}.`);
  }
}
