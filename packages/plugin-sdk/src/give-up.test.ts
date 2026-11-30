import { describe, expect, it } from 'vitest';

import { GiveUp } from './index.js';

/** The mark PaperStack's runner reads on a thrown error. */
const markOf = (error: Error) =>
  (error as unknown as Record<symbol, unknown>)[Symbol.for('paperstack.give-up')];

describe('GiveUp', () => {
  it('is an error a handler throws, saying why it gives up', () => {
    const error = new GiveUp('The tag limit is reached');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('GiveUp');
    expect(error.message).toBe('The tag limit is reached');
    expect(error.reason).toBe('The tag limit is reached');
  });

  it('carries the mark PaperStack tells it apart by, even from a copy of the SDK bundled into a plugin', () => {
    expect(markOf(new GiveUp('No scope for that'))).toBe(true);
    // Any other error is only a failed try, tried again.
    expect(markOf(new Error('Busy'))).toBeUndefined();
  });
});
