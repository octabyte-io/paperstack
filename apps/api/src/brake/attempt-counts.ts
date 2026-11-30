import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { repeat } from '../clock/repeat.js';

/** How often finished entries are dropped. */
const sweepEvery = 15 * 60 * 1000;

/** What counting one try found. */
export interface Tally {
  /** How much longer the key was already paused, in milliseconds; 0 when it wasn't. */
  pausedFor: number;
  /** Whether this try started a pause. */
  pausesNow: boolean;
}

/**
 * The tries behind the brake, each under a key (an email, an IP's count key). Kept in Valkey
 * (`ValkeyAttemptCounts`), or in this process's memory ({@link MemoryAttemptCounts}).
 */
export abstract class AttemptCounts {
  /** How much longer `key` stays paused, in milliseconds; 0 when it isn't paused. */
  abstract pausedFor(key: string): Promise<number>;

  /**
   * Counts one try for `key`, unless `key` is paused: then nothing is counted and the tally says
   * how much longer the pause lasts. When the try makes `limit` tries within the last `window`
   * milliseconds, `key` is paused for the window's length and its count starts over. Each use
   * picks its own window and always passes the same one for its keys.
   */
  abstract record(key: string, limit: number, window: number): Promise<Tally>;

  /** Forgets every try for `key`. */
  abstract clear(key: string): Promise<void>;
}

interface Entry {
  tries: number[];
  pausedUntil: number;
  window: number;
}

/**
 * {@link AttemptCounts} in this process's memory: one api, counts reset when it restarts. Kept
 * while Valkey can't be reached.
 */
@Injectable()
export class MemoryAttemptCounts extends AttemptCounts implements OnModuleInit, OnModuleDestroy {
  private readonly entries = new Map<string, Entry>();
  private stopSweeping: (() => void) | undefined;

  constructor(private readonly clock: Clock) {
    super();
  }

  /** Drops finished entries now and then, so memory can't grow without bound. */
  onModuleInit(): void {
    this.stopSweeping = repeat(() => {
      this.sweep();
    }, sweepEvery);
  }

  onModuleDestroy(): void {
    this.stopSweeping?.();
  }

  pausedFor(key: string): Promise<number> {
    const pausedUntil = this.entries.get(key)?.pausedUntil ?? 0;
    return Promise.resolve(Math.max(0, pausedUntil - this.now()));
  }

  record(key: string, limit: number, window: number): Promise<Tally> {
    const now = this.now();
    const entry = this.entries.get(key) ?? { tries: [], pausedUntil: 0, window };
    if (entry.pausedUntil > now) {
      return Promise.resolve({ pausedFor: entry.pausedUntil - now, pausesNow: false });
    }
    entry.window = window;
    entry.tries = [...entry.tries.filter((time) => time > now - window), now];
    const pauses = entry.tries.length >= limit;
    if (pauses) {
      entry.tries = [];
      entry.pausedUntil = now + window;
    }
    this.entries.set(key, entry);
    return Promise.resolve({ pausedFor: 0, pausesNow: pauses });
  }

  clear(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      const stale = entry.tries.every((time) => time <= now - entry.window);
      if (stale && entry.pausedUntil <= now) this.entries.delete(key);
    }
  }

  private now(): number {
    return this.clock.now().getTime();
  }
}
