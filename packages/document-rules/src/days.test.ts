import { describe, expect, it } from 'vitest';

import { isKnownTimeZone } from './index.js';

describe('isKnownTimeZone', () => {
  it('knows IANA zone names and UTC, and nothing else', () => {
    expect(isKnownTimeZone('Europe/Berlin')).toBe(true);
    expect(isKnownTimeZone('UTC')).toBe(true);
    expect(isKnownTimeZone('Mars/Olympus')).toBe(false);
    expect(isKnownTimeZone('')).toBe(false);
  });
});
