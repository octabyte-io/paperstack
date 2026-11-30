import { Injectable } from '@nestjs/common';

/**
 * How long the worker gives a file text read, how much output it keeps, and how long it waits
 * between tries. Tests swap in other ones (see `swapProviders` in `src/testing/`); the shipped app
 * has no way to change them.
 */
@Injectable()
export class TextReadLimits {
  /** How long reading one file may take before it is stopped, a lasting failure. */
  timeLimitMs = 60_000;
  /** The most the reader may write; over it, the text read so far is kept and the cut logged. */
  outputCapBytes = 10 * 1024 * 1024;
  /** The wait before the second try, doubling before each try after it (30 s, 1 min, 2 min, 4 min). */
  firstRetryMs = 30_000;
}
