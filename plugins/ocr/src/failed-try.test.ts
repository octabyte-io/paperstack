// What OCR does once a try of a page's read fails, as a plain choice: no slow page is needed. Asked
// of the choice itself, an exception to testing from the outside: a page needing five 25-second
// tries to time out is too slow for a test, and the status tests prove the choice is followed.
import { describe, expect, it } from 'vitest';

import { afterFailedTry } from './failed-try.js';

describe('After a failed try of a page', () => {
  it('skips the page as too slow to read when its last try timed out', () => {
    expect(afterFailedTry({ tries: 5, timedOut: true, hopeless: false })).toBe('too_slow');
  });

  it('tries again while the page has tries left, timed out or not', () => {
    expect(afterFailedTry({ tries: 1, timedOut: true, hopeless: false })).toBe('try_again');
    expect(afterFailedTry({ tries: 4, timedOut: false, hopeless: false })).toBe('try_again');
  });

  it('fails the page when its last try failed some other way', () => {
    expect(afterFailedTry({ tries: 5, timedOut: false, hopeless: false })).toBe('failed');
  });

  it('fails the page at once when trying again can’t help', () => {
    expect(afterFailedTry({ tries: 1, timedOut: false, hopeless: true })).toBe('failed');
  });
});
