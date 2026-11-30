import { BullModule } from '@nestjs/bullmq';
import { type DynamicModule, Injectable, Logger, Module } from '@nestjs/common';

/**
 * Injection token of the key prefix every queue key starts with (`paperstack`). Tests swap in one
 * of their own (see `swapProviders` in `src/testing/`), so test files sharing one Valkey never see
 * each other's jobs; the shipped app has no switch.
 */
export const QUEUE_PREFIX = Symbol('QueuePrefix');

/**
 * Logs a lost connection to the queue server once per outage, however many connections lose it
 * and however often they retry. Every queue and worker reports to it from its `error` handler,
 * which also keeps a lost connection from crashing the process.
 */
@Injectable()
export class QueueOutageLog {
  private readonly logger = new Logger('Queue');
  private down = false;

  /** A connection lost the queue server: logged unless this outage already is. */
  lost(error: unknown): void {
    if (this.down) return;
    this.down = true;
    this.logger.error(`Lost the connection to the queue server. ${String(error)}`);
  }

  /** The queue server answered again: the next loss is a new outage. */
  back(): void {
    this.down = false;
  }
}

/** What every user of the queue shares: the key prefix and the outage log. */
@Module({
  providers: [{ provide: QUEUE_PREFIX, useValue: 'paperstack' }, QueueOutageLog],
  exports: [QUEUE_PREFIX, QueueOutageLog],
})
export class QueueBasicsModule {}

@Module({})
export class QueueModule {
  /**
   * Connects every queue to the Redis-compatible server at `redisUrl` (Valkey in the install),
   * reconnecting in the background whenever it can't be reached. Once connected, a command that
   * can't reach the server fails after one reconnect attempt rather than waiting for it, so a
   * request never hangs on the queue.
   */
  static forRoot(redisUrl: string): DynamicModule {
    return {
      module: QueueModule,
      imports: [
        BullModule.forRootAsync({
          imports: [QueueBasicsModule],
          inject: [QUEUE_PREFIX],
          useFactory: (prefix: string) => ({
            prefix,
            connection: { url: redisUrl, maxRetriesPerRequest: 1 },
          }),
        }),
      ],
    };
  }
}
