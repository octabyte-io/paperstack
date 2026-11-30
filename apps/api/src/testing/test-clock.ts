import type { Clock } from '../clock/clock.js';

/** A clock that stands still until a test moves it. Swap it in for {@link Clock}. */
export class TestClock implements Clock {
  private time = new Date('2026-03-01T09:00:00.000Z');

  now(): Date {
    return new Date(this.time);
  }

  set(time: Date): void {
    this.time = new Date(time);
  }
}

/** A clock that runs with the real time, moved on by however much a test skips. */
export class SkippingClock implements Clock {
  private skipped = 0;

  now(): Date {
    return new Date(Date.now() + this.skipped);
  }

  /** Moves the clock on by `ms` milliseconds. */
  skip(ms: number): void {
    this.skipped += ms;
  }
}

/**
 * A {@link TestClock} that, while `stepping`, moves a minute on each time it is read: so every
 * request finds its flood-limit bucket refilled.
 */
export class SteppingClock extends TestClock {
  stepping = false;

  override now(): Date {
    if (this.stepping) this.set(new Date(super.now().getTime() + 60 * 1000));
    return super.now();
  }
}
