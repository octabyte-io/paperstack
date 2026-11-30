import { describe, expect, it } from 'vitest';
import { isObject } from './plugin-screens.js';

describe('a bridge message’s shape', () => {
  it('is an object only when it is one, never a list or nothing', () => {
    expect([{ type: 'ready' }, Object.create(null)].map(isObject)).toEqual([true, true]);
    expect([[], null, undefined, 'ready', 1].map(isObject)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});
