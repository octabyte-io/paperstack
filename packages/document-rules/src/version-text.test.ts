// The version text rules read on their own: the api's file text and plugin text tests and the
// shared plugin text checks prove them against a real api and the plugin SDK's test environment.
import { describe, expect, it } from 'vitest';

import { firstCharacters, tidyPlainText } from './index.js';

describe('tidyPlainText', () => {
  it('joins hyphen-split words, plain-letters ligatures and squeezes spaces and control characters', () => {
    expect(tidyPlainText(' ter-\r\n mination\tof ﬁles\u0007\fnext ')).toBe(
      'termination of files\nnext',
    );
  });
});

describe('firstCharacters', () => {
  it('keeps a text no longer than asked as it is', () => {
    expect(firstCharacters('abc', 3)).toBe('abc');
  });

  it('cuts before a character written as two halves rather than through it', () => {
    expect(firstCharacters('ab😀', 3)).toBe('ab');
  });
});
