import { Injectable } from '@nestjs/common';
import { eventRetries } from '@paperstack/limits';

/**
 * The waits and limits of event delivery. Tests swap in shorter ones (see `startTestWorker` in
 * `src/testing/`); the shipped app has no way to change them.
 */
@Injectable()
export class DeliveryTimings {
  /** How often the worker looks for new events besides being woken by a `NOTIFY`. */
  backstopMs = 30_000;
  /** The wait before a handler's second try on an event, doubling before each try after it. */
  firstRetryMs: number = eventRetries.firstRetryMs;
  /** How long one try may take before it counts as failed. */
  tryLimitMs = 30_000;
}
