import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { Redis } from 'ioredis';

/**
 * Injection token of the key prefix every count's key starts with (`paperstack-counts`), apart
 * from the queue's keys. Tests swap in one of their own (see `swapProviders` in `src/testing/`),
 * so test apis sharing one Valkey never see each other's counts; the shipped app has no switch.
 */
export const COUNT_PREFIX = Symbol('CountPrefix');

/** Injection token of the address of the Redis-compatible server counts are kept in. */
export const REDIS_URL = Symbol('CountsRedisUrl');

/** How long a command may take before the count is kept in memory instead. */
const commandTimeout = 1000;

/**
 * Where the brake keeps its counts (and any other count shared between api copies): in Valkey,
 * so they survive a restart and are shared, else in this process's memory while Valkey can't be
 * reached. It never waits for Valkey: a command fails at once while the connection is down
 * (`enableOfflineQueue: false`, no retries), and that count is kept in memory instead. It goes
 * back to Valkey as soon as Valkey answers again. Each outage is logged once.
 */
@Injectable()
export class CountStore implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Counts');
  private readonly valkey: Redis;
  private down = false;

  constructor(@Inject(REDIS_URL) redisUrl: string, @Inject(COUNT_PREFIX) prefix: string) {
    this.valkey = new Redis(redisUrl, {
      keyPrefix: `${prefix}:`,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      commandTimeout,
      connectTimeout: commandTimeout,
    });
    this.valkey.on('error', (error) => {
      this.lost(error);
    });
  }

  /**
   * Lets the first connection settle before the api takes requests, so a reachable Valkey counts
   * the very first try. Waits only until Valkey answers or the connection fails.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (this.valkey.status === 'ready') return;
    await new Promise<void>((settled) => {
      const done = () => {
        for (const event of ['ready', 'error', 'close']) this.valkey.off(event, done);
        settled();
      };
      for (const event of ['ready', 'error', 'close']) this.valkey.once(event, done);
    });
  }

  onModuleDestroy(): void {
    this.valkey.disconnect();
  }

  /**
   * Counts in Valkey with `inValkey`, or in memory with `inMemory` when Valkey can't be reached
   * right now. Never refuses a count because Valkey is missing.
   */
  async count<T>(inValkey: (valkey: Redis) => Promise<T>, inMemory: () => Promise<T>): Promise<T> {
    let counted: T;
    try {
      counted = await inValkey(this.valkey);
    } catch (error) {
      this.lost(error);
      return inMemory();
    }
    this.down = false;
    return counted;
  }

  /**
   * Whether Valkey answers right now, without waiting for it. Counts and the queue share the one
   * Valkey, so this is also whether the queue server can be reached. A failure is logged once per
   * outage by the connection's own `error` handler.
   */
  async isReachable(): Promise<boolean> {
    try {
      await this.valkey.ping();
      return true;
    } catch {
      return false;
    }
  }

  /** Valkey can't be reached: logged unless this outage already is. */
  private lost(error: unknown): void {
    if (this.down) return;
    this.down = true;
    this.logger.error(
      `Lost the connection to Valkey; counting in this api's memory until it is back. ${String(error)}`,
    );
  }
}
