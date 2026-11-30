// The major-number rule on hand-written allowed-breaks lines: which lines a check accepts between the release
// it compares with and this release, and the finding each refused line gives.
import { describe, expect, it } from 'vitest';

import { allowedBreaksFile, judgeAllowedBreaks } from './allowed-breaks.ts';
import { parseVersion } from './version.ts';

const realBreak =
  'Plugin SDK: definePlugin: lost its `name` option. Reason: names come from the manifest.';
const falseAlarm =
  'Plugin SDK: definePlugin: gained an optional argument. Not a break, because old calls still compile.';
const securityFix =
  'Plugin manifest: ui.page.url: now refuses `javascript:` links. Security fix: a page could run script.';
const oasdiffLine =
  'GET /api/v1/documents removed the required property `title`. Reason: titles moved to versions.';

const file = ['# Notes are skipped.', '', realBreak, falseAlarm, securityFix, oasdiffLine].join(
  '\n',
);

const ownsPluginLines = (line: string) => line.startsWith('Plugin ');

function judge(compared: string, current: string) {
  return judgeAllowedBreaks(
    file,
    { compared: parseVersion(compared), current: parseVersion(current) },
    'Plugin SDK',
    ownsPluginLines,
  );
}

describe('the allowed-breaks major-number rule', () => {
  it.each([
    ['0.3.0', '0.4.0'],
    ['0.11.0', '1.0.0'],
    ['1.4.2', '2.0.0'],
  ])('accepts a real-break line from %s to %s', (compared, current) => {
    const { accepted, refused } = judge(compared, current);
    expect(refused).toEqual([]);
    expect(accepted.map(({ number, excuse }) => [number, excuse])).toEqual([
      [3, 'real break'],
      [4, 'false alarm'],
      [5, 'security fix'],
    ]);
  });

  it('refuses a real-break line from 1.0.0 to 1.1.0, naming its place and what to do', () => {
    const { refused } = judge('1.0.0', '1.1.0');
    expect(refused).toEqual([
      {
        promise: 'Plugin SDK',
        place: `${allowedBreaksFile} line 3`,
        change: `"${realBreak}" excuses a real break, but this release (1.1.0) keeps the major of v1.0.0, the release it is compared with`,
        todo: expect.stringContaining('A real break waits for the next major') as unknown,
      },
    ]);
  });

  it.each([
    ['1.0.0', '1.1.0'],
    ['1.3.0', '1.3.1'],
    ['2.0.0', '2.1.0'],
  ])('accepts false-alarm and security lines from %s to %s', (compared, current) => {
    const { accepted } = judge(compared, current);
    expect(accepted.map(({ text }) => text)).toEqual([falseAlarm, securityFix]);
  });

  it('judges only the lines the check owns', () => {
    const { accepted, refused } = judgeAllowedBreaks(
      file,
      { compared: parseVersion('1.0.0'), current: parseVersion('1.1.0') },
      '/api/v1',
      (line) => line.startsWith('GET '),
    );
    expect(accepted).toEqual([]);
    expect(refused.map(({ place }) => place)).toEqual([`${allowedBreaksFile} line 6`]);
  });
});
