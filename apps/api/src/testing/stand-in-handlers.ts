import { DeliveryTimings } from '../events/delivery-timings.js';
import type { EventHandler } from '../events/event-handler.js';
import type { EventName, StoredEvent } from '../events/event-shapes.js';

/**
 * A test-only handler: keeps every event it handled, in order. `before` runs first on each try,
 * to hold the try up or make it fail by throwing.
 */
export class StandInHandler implements EventHandler {
  readonly received: StoredEvent[] = [];

  constructor(
    readonly name: string,
    readonly wants: readonly EventName[] = ['document.updated'],
    private readonly before?: (event: StoredEvent) => Promise<void>,
  ) {}

  async handle(event: StoredEvent): Promise<void> {
    await this.before?.(event);
    this.received.push(event);
  }
}

/** Delivery timings for tests: no backstop unless given, and short waits. */
export function shortDeliveryTimings(timings: Partial<DeliveryTimings> = {}): DeliveryTimings {
  return Object.assign(new DeliveryTimings(), {
    backstopMs: 60 * 60 * 1000,
    firstRetryMs: 50,
    tryLimitMs: 5000,
    ...timings,
  });
}

/** A gate a test opens by hand: `passed` settles once `open` is called. */
export function gate(): { passed: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const passed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { passed, open };
}
