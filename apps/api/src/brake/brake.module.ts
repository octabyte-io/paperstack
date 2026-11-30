import { Module } from '@nestjs/common';
import { AttemptCounts, MemoryAttemptCounts } from './attempt-counts.js';
import { Brake } from './brake.js';
import { ValkeyAttemptCounts } from './valkey-attempt-counts.js';

/** The brake on guessing, for sign-in, setup, invite and verify links, and on test and verify emails. */
@Module({
  providers: [
    Brake,
    MemoryAttemptCounts,
    { provide: AttemptCounts, useClass: ValkeyAttemptCounts },
  ],
  exports: [Brake],
})
export class BrakeModule {}
