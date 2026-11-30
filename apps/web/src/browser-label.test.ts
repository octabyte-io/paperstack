import { describe, expect, it } from 'vitest';
import { browserLabel } from './browser-label';

describe('the label of a browser you are signed in on', () => {
  it('names the browser and the system', () => {
    expect(browserLabel({ browser: 'Firefox', os: 'Windows' })).toBe('Firefox on Windows');
  });

  it('names only the browser when the system is unknown', () => {
    expect(browserLabel({ browser: 'Firefox', os: null })).toBe('Firefox');
  });

  it('names only the system when the browser is unknown', () => {
    expect(browserLabel({ browser: null, os: 'Windows' })).toBe('Windows');
  });

  it('says "Unknown browser" when neither is known', () => {
    expect(browserLabel({ browser: null, os: null })).toBe('Unknown browser');
  });
});
