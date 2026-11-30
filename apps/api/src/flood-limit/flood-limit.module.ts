import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { FloodLimitSettings } from '../settings/settings.js';
import { FLOOD_LIMITS, FloodLimit } from './flood-limit.js';
import { MemoryTokenBuckets, TokenBuckets } from './token-buckets.js';
import { ValkeyTokenBuckets } from './valkey-token-buckets.js';

/**
 * The flood limit, shared with the guard that knows who is calling (in `src/sessions/`), which
 * applies it once the session is known and before any brake.
 */
@Global()
@Module({})
export class FloodLimitModule {
  static forRoot(limits: FloodLimitSettings): DynamicModule {
    return {
      module: FloodLimitModule,
      providers: [
        { provide: FLOOD_LIMITS, useValue: limits },
        FloodLimit,
        MemoryTokenBuckets,
        { provide: TokenBuckets, useClass: ValkeyTokenBuckets },
      ],
      exports: [FloodLimit],
    };
  }
}
