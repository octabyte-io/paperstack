import { Global, Injectable, Module } from '@nestjs/common';

/**
 * The current time. Everything that depends on the time reads it here, so tests can swap in a
 * clock they move by hand (see `swapProviders` in `src/testing/`); the shipped app has no way to
 * change it.
 */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}

/** Shares the one {@link Clock} with every module. */
@Global()
@Module({ providers: [Clock], exports: [Clock] })
export class ClockModule {}
