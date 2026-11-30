import type { Logger } from '@nestjs/common';
import { day } from './days.js';
import { RepeatedSweep } from './repeated-sweep.js';

/**
 * A background clean-up that runs once when the api starts, then once a day. A failed sweep is only
 * logged, after `failureMessage`: the next one catches up.
 */
export abstract class DailySweep extends RepeatedSweep {
  constructor(logger: Logger, failureMessage: string) {
    super(logger, failureMessage, day);
  }
}
