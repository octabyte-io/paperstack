import { Injectable } from '@nestjs/common';

/**
 * How long the worker gives a thumbnail and waits between tries. Tests swap in shorter ones (see
 * `swapProviders` in `src/testing/`); the shipped app has no way to change them.
 */
@Injectable()
export class ThumbnailTimings {
  /** How long making one thumbnail may take before it is stopped, a lasting failure. */
  timeLimitMs = 30_000;
  /** The wait before the second try, doubling before each try after it (30 s, 1 min, 2 min, 4 min). */
  firstRetryMs = 30_000;
}
