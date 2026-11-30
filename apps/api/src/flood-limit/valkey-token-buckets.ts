import { Injectable } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { CountStore } from '../counts/count-store.js';
import {
  type Bucket,
  MemoryTokenBuckets,
  type Take,
  TokenBuckets,
  tokenUnits,
} from './token-buckets.js';

/**
 * Takes one token in one script, as `takeToken` does, so two api copies taking from the same
 * bucket at once never lose a token. A key is a hash: `units` (tokens, in token units), `at` and
 * `dry`. Times come from the api's {@link Clock}, never Valkey's. The key expires once its bucket
 * would be full again, which is what a missing key means. Answers `{waitFor, firstRefusal}` as
 * `[number, 0 | 1]`.
 */
const takeScript = `
local now, jar, perMinute, token = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4])
local full = jar * token
local state = redis.call('HMGET', KEYS[1], 'units', 'at', 'dry')
local units, at, dry = tonumber(state[1] or full), tonumber(state[2] or now), state[3] == '1'
units = math.min(full, units + math.max(0, now - at) * perMinute)
local waitFor, first = 0, 0
if units >= token then
  units = units - token
  dry = false
else
  waitFor = math.ceil((token - units) / perMinute)
  if not dry then first = 1 end
  dry = true
end
redis.call('HSET', KEYS[1], 'units', string.format('%.0f', units), 'at', ARGV[1], 'dry', dry and '1' or '0')
redis.call('PEXPIRE', KEYS[1], math.max(1, math.ceil((full - units) / perMinute)))
return {waitFor, first}
`;

/**
 * {@link TokenBuckets} in Valkey, so buckets are shared between api copies and survive a restart.
 * While Valkey can't be reached, this api counts in its own memory instead.
 */
@Injectable()
export class ValkeyTokenBuckets extends TokenBuckets {
  constructor(
    private readonly store: CountStore,
    private readonly memory: MemoryTokenBuckets,
    private readonly clock: Clock,
  ) {
    super();
  }

  take(key: string, bucket: Bucket): Promise<Take> {
    return this.store.count(
      async (valkey) => {
        const [waitFor, firstRefusal] = (await valkey.eval(
          takeScript,
          1,
          key,
          this.clock.now().getTime(),
          bucket.jar,
          bucket.perMinute,
          tokenUnits,
        )) as [number, number];
        return { waitFor, firstRefusal: firstRefusal === 1 };
      },
      () => this.memory.take(key, bucket),
    );
  }
}
