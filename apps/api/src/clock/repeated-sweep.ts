import type { Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { repeat } from './repeat.js';

/**
 * A background task that runs once when the app starts, then every `every` milliseconds. A failed
 * run is only logged, after `failureMessage`: the next one catches up.
 */
export abstract class RepeatedSweep implements OnApplicationBootstrap, OnModuleDestroy {
  private stop: (() => void) | undefined;

  constructor(
    protected readonly logger: Logger,
    private readonly failureMessage: string,
    private readonly every: number,
  ) {}

  /** Does one run. */
  protected abstract sweep(): Promise<void>;

  async onApplicationBootstrap(): Promise<void> {
    await this.runNow();
    this.stop = repeat(() => void this.runNow(), this.every);
  }

  onModuleDestroy(): void {
    this.stop?.();
  }

  /** Does one run now, besides the timed ones, logging it if it fails. */
  protected async runNow(): Promise<void> {
    try {
      await this.sweep();
    } catch (error) {
      this.logger.error(`${this.failureMessage}: ${String(error)}`);
    }
  }
}
