import { describe, expect, it } from 'vitest';

import { ItemFailed } from './index.js';

/** The mark PaperStack's runner reads on a thrown error. */
const markOf = (error: Error) =>
  (error as unknown as Record<symbol, unknown>)[Symbol.for('paperstack.item-failed')];

describe('ItemFailed', () => {
  it('is an error a job’s item step throws, saying why the item failed', () => {
    const error = new ItemFailed('The file is empty');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ItemFailed');
    expect(error.message).toBe('The file is empty');
  });

  it('carries the mark PaperStack tells it apart by, even from a copy of the SDK bundled into a plugin', () => {
    expect(markOf(new ItemFailed('The file is empty'))).toBe(true);
    // Any other error is only a failed try, tried again.
    expect(markOf(new Error('Busy'))).toBeUndefined();
  });
});
