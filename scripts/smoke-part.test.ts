import { describe, expect, it } from 'vitest';

import {
  browserShareCount,
  browserShareStarts,
  browserTestFiles,
  shareFiles,
  smokeRun,
} from './smoke-part.ts';

describe('pnpm smoke --part and --share', () => {
  it('runs all of it unless asked for a half', () => {
    expect(smokeRun(['node', 'smoke.ts', '--no-build'])).toEqual({ part: 'all' });
    expect(smokeRun(['node', 'smoke.ts', '--part', 'core'])).toEqual({ part: 'core' });
    expect(smokeRun(['node', 'smoke.ts', '--no-build', '--part', 'browser'])).toEqual({
      part: 'browser',
    });
  });

  it('runs a share of the browser tests', () => {
    expect(smokeRun(['--part', 'browser', '--share', '2'])).toEqual({ part: 'browser', share: 2 });
  });

  it('refuses any other half', () => {
    expect(() => smokeRun(['--part', 'email'])).toThrow('takes core or browser, not email');
    expect(() => smokeRun(['--part'])).toThrow('not undefined');
  });

  it('refuses a share outside the browser half or out of range', () => {
    expect(() => smokeRun(['--part', 'core', '--share', '1'])).toThrow('goes with --part browser');
    expect(() => smokeRun(['--share', '1'])).toThrow('goes with --part browser');
    for (const share of ['0', String(browserShareCount + 1), 'two', '1/3']) {
      expect(() => smokeRun(['--part', 'browser', '--share', share])).toThrow(`not ${share}`);
    }
  });
});

describe('the shares of the browser tests', () => {
  it('hold every spec file once, in file order, each share starting where it says', () => {
    const files = browserTestFiles();
    const shares = Array.from({ length: browserShareCount }, (_, i) => shareFiles(files, i + 1));
    expect(shares.flat()).toEqual(files);
    expect(shares.slice(1).map((share) => share[0])).toEqual(browserShareStarts);
    for (const share of shares) expect(share.length).toBeGreaterThan(0);
  });

  it('refuses a share start with no such file', () => {
    expect(() => shareFiles(['a.spec.ts'], 1)).toThrow('no browser test file');
  });
});
