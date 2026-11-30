import { describe, expect, it } from 'vitest';

import { misfitLine, misfitWhy } from '../core/index.js';
import { paperstackFit, type PaperStackMisfit } from './index.js';

describe('paperstackFit', () => {
  it.each([
    ['^0.9.0', '0.9.0'],
    ['^0.9.0', '0.9.7'],
    ['>=0.9.0 <0.10.0', '0.9.2'],
    ['0.9.x || ^1.0.0', '1.4.0'],
    ['0.9.0 - 1.0.0', '1.0.0'],
    // A prerelease is checked as the release it previews.
    ['^1.1.0', '1.1.0-beta.1'],
    ['^1.0.0', '1.0.0-rc.1'],
    ['^1.0.0', '1.0.0'],
    ['^0.9.0', '0.9.0-beta.1'],
    ['^0.9.0', '0.9.1-beta.1'],
    // A built-in plugin names the very version it ships in, a prerelease too.
    ['1.0.0-rc.1', '1.0.0-rc.1'],
    ['0.12.0', '0.12.0'],
  ])('lets a plugin needing %s run on PaperStack %s', (range, running) => {
    expect(paperstackFit(range, running)).toEqual({ fits: true });
  });

  it.each([
    ['^0.9.0', '0.10.0'],
    ['^0.9.0', '0.8.9'],
    ['^1.2.0', '0.9.0'],
    ['>=99', '0.9.0'],
    ['^1.1.0', '1.0.0'],
    // Refused on the release, so refused on its prereleases too.
    ['^1.1.0', '1.0.0-rc.1'],
    ['<1.0.0', '1.0.0'],
    ['<1.0.0', '1.0.0-rc.1'],
    ['^0.9.0', '0.10.0-beta.1'],
    // A version pinned to one prerelease fits only that prerelease.
    ['1.0.0-rc.1', '1.0.0'],
    ['1.0.0-rc.1', '1.0.0-rc.2'],
  ])('refuses a plugin needing %s on PaperStack %s', (range, running) => {
    expect(paperstackFit(range, running)).toMatchObject({ fits: false, needs: range, running });
  });
});

/** The misfit of a plugin needing `range` on PaperStack `running`, which must not fit. */
function misfit(range: string, running: string): PaperStackMisfit {
  const fit = paperstackFit(range, running);
  if (fit.fits) throw new Error(`${range} fits ${running}`);
  return fit;
}

describe('misfitLine', () => {
  it.each([
    ['^0.12.0', '1.0.0'],
    ['>=0.12.0 <0.13.0', '1.0.0-rc.1'],
    ['<1.0.0', '1.3.0'],
  ])('names a plugin needing %s on PaperStack %s as made for 0.x', (range, running) => {
    const line = `Word Count was made for PaperStack 0.x and needs ${range}; this is ${running}. Ask its author for a 1.x version.`;

    expect(misfitLine('Word Count', misfit(range, running))).toBe(line);
    expect(misfitLine('Word Count', misfit(range, running), 'it can’t be installed')).toBe(line);
  });

  it.each([
    ['^1.2.0', '1.0.0'],
    ['^0.12.0', '0.13.0'],
    ['^2.0.0', '1.0.0'],
    ['0.9.x || ^1.2.0', '1.0.0'],
  ])('says what a plugin needing %s on PaperStack %s needs', (range, running) => {
    expect(misfitLine('Word Count', misfit(range, running))).toBe(
      `Word Count needs PaperStack ${range}, this is ${running}.`,
    );
    expect(misfitLine('Word Count', misfit(range, running), 'it can’t be installed')).toBe(
      `Word Count needs PaperStack ${range}, this is ${running}, so it can’t be installed.`,
    );
  });
});

describe('misfitWhy', () => {
  it('says why after the plugin’s name, leaving the last full stop to the sentence', () => {
    expect(misfitWhy(misfit('^1.2.0', '0.9.0'))).toBe('needs PaperStack ^1.2.0, this is 0.9.0');
    expect(misfitWhy(misfit('^0.12.0', '1.0.0'))).toBe(
      'was made for PaperStack 0.x and needs ^0.12.0; this is 1.0.0. Ask its author for a 1.x version',
    );
  });
});
