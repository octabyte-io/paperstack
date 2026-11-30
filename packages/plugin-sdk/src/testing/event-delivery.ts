// How the test environment hands events to the plugin under test, as the worker delivers them
// (see the ADR on events waiting in PostgreSQL): each document's (each subject's) events in order,
// one at a time, while different subjects run side by side. A failed try is tried again the real
// number of times, with the waits between tries skipped; `GiveUp` fails the event at once; a try
// that fails after the plugin stopped hearing the event (it was turned off meanwhile) is dropped.
// Failures are kept as plain data, never thrown into the test.
import type { PaperStackEvent, PaperStackEventVersion } from '@octabyte-io/paperstack-api-client';
import { eventRetries } from '@paperstack/limits';

import type { EventName } from '../plugin.js';
import type { SentEvent } from './in-memory/world.js';

/** Any event at any of its versions, as a plugin's handlers may be handed one. */
export type AnyEvent = {
  [Name in EventName]: PaperStackEvent<Name, PaperStackEventVersion<Name>>;
}[EventName];

/** One event the plugin failed: after its last try, or at once when it gave up. */
export interface FailedEvent {
  /** The event, as the plugin was handed it. */
  readonly event: AnyEvent;
  /** How many times the plugin was handed it. */
  readonly tries: number;
  /** Why its last try failed: the error's message, or the reason given to `GiveUp`. */
  readonly error: string;
}

/** How one try of an event went: `error` is null when it worked. */
export interface TryOutcome {
  readonly error: string | null;
  readonly gaveUp: boolean;
}

/** The plugin, as the delivery sees it. */
export interface Hearer {
  /** Whether the plugin hears `sent` now. */
  hears(sent: SentEvent): boolean;
  /** Hands `event` to the plugin's handler once. */
  tryOnce(event: AnyEvent): Promise<TryOutcome>;
}

/** The events sent and not yet handed on, delivered to one plugin. */
export class EventDelivery {
  readonly failed: FailedEvent[] = [];
  /** The events still to hand on, by subject, while that subject's line runs. */
  readonly #lines = new Map<string, { readonly queue: SentEvent[]; running: Promise<void> }>();

  constructor(
    private readonly waiting: SentEvent[],
    private readonly plugin: Hearer,
  ) {}

  /** Hands on every waiting event, and every event that work sends, until nothing is left. */
  async settle(): Promise<void> {
    this.#take();
    while (this.#lines.size > 0) {
      await Promise.all([...this.#lines.values()].map(({ running }) => running));
      this.#take();
    }
  }

  /** Moves each waiting event the plugin hears onto its subject's line, starting idle lines. */
  #take(): void {
    for (const sent of this.waiting.splice(0)) {
      if (!this.plugin.hears(sent)) continue;
      const { kind, id } = sent.event.subject;
      const key = `${kind}:${id}`;
      const line = this.#lines.get(key);
      if (line) {
        line.queue.push(sent);
        continue;
      }
      const started = { queue: [sent], running: Promise.resolve() };
      this.#lines.set(key, started);
      started.running = this.#run(key, started.queue);
    }
  }

  /** One subject's line: its events in order, each finished before the next starts. */
  async #run(key: string, queue: SentEvent[]): Promise<void> {
    for (let sent = queue.shift(); sent !== undefined; sent = queue.shift()) {
      await this.#deliver(sent);
      this.#take();
    }
    this.#lines.delete(key);
  }

  /** Tries `sent` until it works, is dropped, or fails for good. */
  async #deliver(sent: SentEvent): Promise<void> {
    for (let tries = 1; ; tries += 1) {
      const { error, gaveUp } = await this.plugin.tryOnce(sent.event);
      if (error === null || !this.plugin.hears(sent)) return;
      if (gaveUp || tries >= eventRetries.triesInAll) {
        this.failed.push({ event: sent.event, tries, error });
        return;
      }
    }
  }
}
