import { describe, expect, it } from 'vitest';

import { smokeRun } from './smoke-part.ts';

describe('pnpm smoke --part and --shard', () => {
  it('runs all of it unless asked for a half', () => {
    expect(smokeRun(['node', 'smoke.ts', '--no-build'])).toEqual({ part: 'all' });
    expect(smokeRun(['node', 'smoke.ts', '--part', 'core'])).toEqual({ part: 'core' });
    expect(smokeRun(['node', 'smoke.ts', '--no-build', '--part', 'browser'])).toEqual({
      part: 'browser',
    });
  });

  it('runs a share of the browser tests', () => {
    expect(smokeRun(['--part', 'browser', '--shard', '2/3'])).toEqual({
      part: 'browser',
      shard: { index: 2, total: 3 },
    });
  });

  it('refuses any other half', () => {
    expect(() => smokeRun(['--part', 'email'])).toThrow('takes core or browser, not email');
    expect(() => smokeRun(['--part'])).toThrow('not undefined');
  });

  it('refuses a share outside the browser half or out of range', () => {
    expect(() => smokeRun(['--part', 'core', '--shard', '1/2'])).toThrow(
      'goes with --part browser',
    );
    expect(() => smokeRun(['--shard', '1/2'])).toThrow('goes with --part browser');
    expect(() => smokeRun(['--part', 'browser', '--shard', '3/2'])).toThrow('not 3/2');
    expect(() => smokeRun(['--part', 'browser', '--shard', '0/2'])).toThrow('not 0/2');
    expect(() => smokeRun(['--part', 'browser', '--shard', 'two'])).toThrow('not two');
  });
});
