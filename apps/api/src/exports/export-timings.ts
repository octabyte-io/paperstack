import { Injectable } from '@nestjs/common';
import { hour } from '../clock/days.js';

/**
 * How long the worker waits before trying a failed export again, and how often it cleans up old
 * exports. Tests swap in shorter times (see `swapProviders` in `src/testing/`); the shipped app
 * has no way to change them.
 */
@Injectable()
export class ExportTimings {
  /** The wait before an export's second try, doubled before its third (30 s, then 1 min). */
  firstRetryMs = 30_000;
  /** How often the clean-up of exports past their time runs (once an hour). */
  sweepEveryMs = hour;
}
