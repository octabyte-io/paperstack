import { type DynamicModule, Global, Module } from '@nestjs/common';
import { COUNT_PREFIX, CountStore, REDIS_URL } from './count-store.js';

/** Shares the one {@link CountStore} with every module that counts. */
@Global()
@Module({})
export class CountsModule {
  /** Keeps counts in the Redis-compatible server at `redisUrl` (Valkey in the install). */
  static forRoot(redisUrl: string): DynamicModule {
    return {
      module: CountsModule,
      providers: [
        { provide: REDIS_URL, useValue: redisUrl },
        { provide: COUNT_PREFIX, useValue: 'paperstack-counts' },
        CountStore,
      ],
      exports: [CountStore],
    };
  }
}
