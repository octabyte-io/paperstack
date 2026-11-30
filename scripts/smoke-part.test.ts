import { describe, expect, it } from 'vitest';

import { smokePart } from './smoke-part.ts';

describe('pnpm smoke --part', () => {
  it('runs all of it unless asked for a half', () => {
    expect(smokePart(['node', 'smoke.ts', '--no-build'])).toBe('all');
    expect(smokePart(['node', 'smoke.ts', '--part', 'core'])).toBe('core');
    expect(smokePart(['node', 'smoke.ts', '--no-build', '--part', 'browser'])).toBe('browser');
  });

  it('refuses any other half', () => {
    expect(() => smokePart(['--part', 'email'])).toThrow('takes core or browser, not email');
    expect(() => smokePart(['--part'])).toThrow('not undefined');
  });
});
