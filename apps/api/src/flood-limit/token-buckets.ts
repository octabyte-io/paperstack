import { Injectable } from '@nestjs/common';
import { Clock } from '../clock/clock.js';

/** How often, at most, full buckets are dropped from memory. */
const sweepEvery = 15 * 60 * 1000;

/**
 * One token in the units buckets count in. A bucket refilling `perMinute` tokens a minute gains
 * exactly `perMinute` units each millisecond, so counting stays in whole numbers.
 */
export const tokenUnits = 60_000;

/** A token bucket's shape: how many tokens it holds when full, and how many come back a minute. */
export interface Bucket {
  jar: number;
  perMinute: number;
}

/** What taking one token found. */
export interface Take {
  /** Milliseconds until the next token, when none was left (the request is refused); else 0. */
  waitFor: number;
  /** Whether this refusal is the first since the bucket last let a request through. */
  firstRefusal: boolean;
}

/** A bucket's state: its tokens (in {@link tokenUnits}), when they were counted, and whether it is refusing. */
interface BucketState {
  units: number;
  at: number;
  dry: boolean;
}

/**
 * Takes one token from `state` (a full bucket when missing) at `now`, after adding back what
 * refilled since it was last counted. The Valkey script does the same, step for step.
 */
function takeToken(
  state: BucketState | undefined,
  bucket: Bucket,
  now: number,
): { state: BucketState; take: Take } {
  const full = bucket.jar * tokenUnits;
  const elapsed = Math.max(0, now - (state?.at ?? now));
  const units = Math.min(full, (state?.units ?? full) + elapsed * bucket.perMinute);
  if (units >= tokenUnits) {
    return {
      state: { units: units - tokenUnits, at: now, dry: false },
      take: { waitFor: 0, firstRefusal: false },
    };
  }
  return {
    state: { units, at: now, dry: true },
    take: {
      waitFor: Math.ceil((tokenUnits - units) / bucket.perMinute),
      firstRefusal: !(state?.dry ?? false),
    },
  };
}

/**
 * The flood limit's token buckets, each under a key (a user's group, an IP's count key). Kept in
 * Valkey (`ValkeyTokenBuckets`), or in this process's memory ({@link MemoryTokenBuckets}).
 */
export abstract class TokenBuckets {
  /**
   * Takes one token from `key`'s bucket, shaped as `bucket` (each key always passes the same
   * shape). With no token left nothing is taken, and the answer says how long until the next.
   */
  abstract take(key: string, bucket: Bucket): Promise<Take>;
}

interface Entry {
  state: BucketState;
  bucket: Bucket;
}

/**
 * {@link TokenBuckets} in this process's memory: one api, buckets full again when it restarts.
 * Kept while Valkey can't be reached.
 */
@Injectable()
export class MemoryTokenBuckets extends TokenBuckets {
  private readonly entries = new Map<string, Entry>();
  private sweptAt = 0;

  constructor(private readonly clock: Clock) {
    super();
  }

  take(key: string, bucket: Bucket): Promise<Take> {
    const now = this.clock.now().getTime();
    this.sweep(now);
    const { state, take } = takeToken(this.entries.get(key)?.state, bucket, now);
    this.entries.set(key, { state, bucket });
    return Promise.resolve(take);
  }

  /** Drops buckets that are full again now and then, so memory can't grow without bound. */
  private sweep(now: number): void {
    if (now - this.sweptAt < sweepEvery) return;
    this.sweptAt = now;
    for (const [key, { state, bucket }] of this.entries) {
      const refilled = state.units + (now - state.at) * bucket.perMinute;
      if (refilled >= bucket.jar * tokenUnits) this.entries.delete(key);
    }
  }
}
