import { describe, expect, it } from 'vitest';
import { megabytes, retryWaitMs } from './limits.js';

describe('the wait before another try', () => {
  it('is the first wait after one failed try, then doubles after each one more', () => {
    expect([1, 2, 3, 4].map((failed) => retryWaitMs(30_000, failed))).toEqual([
      30_000, 60_000, 120_000, 240_000,
    ]);
  });
});

describe('megabytes', () => {
  it('words a number of bytes as whole megabytes', () => {
    expect(megabytes(8 * 1024 * 1024)).toBe('8 MB');
  });
});
