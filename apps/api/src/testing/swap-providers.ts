import type { InjectionToken, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { COUNT_PREFIX } from '../counts/count-store.js';
import type { CreateApp } from '../start-api.js';
import { testCountPrefix } from './valkey.js';

/** One provider to replace in the real app, and the stand-in to use for it: a value, or a class Nest builds. */
type Swap =
  { provide: InjectionToken; useValue: unknown } | { provide: InjectionToken; useClass: Type };

/**
 * Builds the real app through Nest's testing module with some providers replaced (a clock that
 * tests move by hand, say). Pass it to `startApi(env, { createApp: swapProviders(...) })`. Each
 * app it builds keeps its counts (the brake's) under a key prefix of its own, unless a swap of
 * `COUNT_PREFIX` names one (to boot an api again on the counts of the one before it).
 */
export function swapProviders(...swaps: Swap[]): CreateApp {
  return async (module, options) => {
    let builder = Test.createTestingModule({ imports: [module] });
    const ownCounts = { provide: COUNT_PREFIX, useValue: testCountPrefix() };
    for (const swap of [ownCounts, ...swaps]) {
      const override = builder.overrideProvider(swap.provide);
      builder =
        'useClass' in swap ? override.useClass(swap.useClass) : override.useValue(swap.useValue);
    }
    // Log through the app's logger while the modules are built too, as `NestFactory.create`
    // does: a provider can log that early (say, the counts losing a Valkey that isn't there).
    const { logger } = options;
    if (logger && !Array.isArray(logger)) builder = builder.setLogger(logger);
    const compiled = await builder.compile();
    return compiled.createNestApplication<NestExpressApplication>(options);
  };
}
