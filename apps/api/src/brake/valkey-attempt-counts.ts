import { Injectable } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { CountStore } from '../counts/count-store.js';
import { AttemptCounts, MemoryAttemptCounts, type Tally } from './attempt-counts.js';

/**
 * Counts one try in one script, so two api copies counting the same key at once never lose a
 * try. A key is a hash: `tries` (the times of the counted tries, comma-separated) and
 * `pausedUntil`. Times come from the api's {@link Clock}, never Valkey's. Answers
 * `{pausedFor, pausesNow}` as `[number, 0 | 1]`.
 */
const recordScript = `
local now, limit, window = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local pausedUntil = tonumber(redis.call('HGET', KEYS[1], 'pausedUntil') or '0')
if pausedUntil > now then return {pausedUntil - now, 0} end
local tries = {}
for time in string.gmatch(redis.call('HGET', KEYS[1], 'tries') or '', '[^,]+') do
  if tonumber(time) > now - window then table.insert(tries, time) end
end
table.insert(tries, ARGV[1])
local pauses = #tries >= limit
if pauses then
  redis.call('HSET', KEYS[1], 'tries', '', 'pausedUntil', string.format('%.0f', now + window))
else
  redis.call('HSET', KEYS[1], 'tries', table.concat(tries, ','))
end
redis.call('PEXPIRE', KEYS[1], window)
return {0, pauses and 1 or 0}
`;

/**
 * {@link AttemptCounts} in Valkey, so a pause survives an api restart and is shared between api
 * copies. While Valkey can't be reached, this api counts in its own memory instead.
 */
@Injectable()
export class ValkeyAttemptCounts extends AttemptCounts {
  constructor(
    private readonly store: CountStore,
    private readonly memory: MemoryAttemptCounts,
    private readonly clock: Clock,
  ) {
    super();
  }

  pausedFor(key: string): Promise<number> {
    return this.store.count(
      async (valkey) => {
        const pausedUntil = Number((await valkey.hget(key, 'pausedUntil')) ?? 0);
        return Math.max(0, pausedUntil - this.now());
      },
      () => this.memory.pausedFor(key),
    );
  }

  record(key: string, limit: number, window: number): Promise<Tally> {
    return this.store.count(
      async (valkey) => {
        const [pausedFor, pausesNow] = (await valkey.eval(
          recordScript,
          1,
          key,
          this.now(),
          limit,
          window,
        )) as [number, number];
        return { pausedFor, pausesNow: pausesNow === 1 };
      },
      () => this.memory.record(key, limit, window),
    );
  }

  /** Forgets `key`'s tries in memory too, so a later outage can't bring back a lifted pause. */
  async clear(key: string): Promise<void> {
    await this.memory.clear(key);
    await this.store.count(
      async (valkey) => {
        await valkey.del(key);
      },
      () => this.memory.clear(key),
    );
  }

  private now(): number {
    return this.clock.now().getTime();
  }
}
