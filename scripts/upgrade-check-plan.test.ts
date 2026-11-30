import { describe, expect, it } from 'vitest';

import {
  snapshotDifferences,
  startingRelease,
  upgradeCheckOptions,
  upgradeLogProblems,
  type Release,
} from './upgrade-check-plan.ts';
import { parseVersion } from './version.ts';

const published = (tag: string): Release => ({ tag, draft: false });
const own = parseVersion('1.3.0');

describe('startingRelease', () => {
  it('starts from the highest published release lower than the one being released', () => {
    const releases = [
      published('v1.1.0'),
      published('v1.2.1'),
      published('v1.2.0'),
      published('v1.3.0'),
      published('v1.4.0'),
    ];

    expect(startingRelease(releases, own)?.text).toBe('1.2.1');
  });

  it('compares numbers, not text (0.10.0 is above 0.9.0)', () => {
    const releases = [published('v0.9.0'), published('v0.10.0')];

    expect(startingRelease(releases, parseVersion('0.11.0'))?.text).toBe('0.10.0');
  });

  it('starts a release candidate from the last release below it', () => {
    const releases = [published('v0.9.0'), published('v1.0.0-rc.1'), published('v1.0.0')];

    expect(startingRelease(releases, parseVersion('1.0.0-rc.2'))?.text).toBe('0.9.0');
  });

  it('skips drafts and releases whose tag is not a version', () => {
    const releases = [
      published('v1.0.0'),
      { tag: 'v1.2.0', draft: true },
      published('v1.2.0-rc.1'),
      published('nightly'),
    ];

    expect(startingRelease(releases, own)?.text).toBe('1.0.0');
  });

  it('finds none with no published release lower than this one, so the check is skipped', () => {
    expect(startingRelease([], own)).toBeUndefined();
    expect(
      startingRelease([published('v1.3.0'), { tag: 'v1.0.0', draft: true }], own),
    ).toBeUndefined();
  });

  it('starts from the release asked for, when it is published and older', () => {
    const releases = [published('v1.0.0'), published('v1.2.0')];

    expect(startingRelease(releases, own, parseVersion('1.0.0'))?.text).toBe('1.0.0');
  });

  it('refuses a release asked for that is not published', () => {
    const releases = [published('v1.2.0'), { tag: 'v1.1.0', draft: true }];

    expect(() => startingRelease(releases, own, parseVersion('1.1.0'))).toThrow(
      'There is no published PaperStack 1.1.0 release to start from',
    );
  });

  it('refuses a release asked for that is not older than this one', () => {
    const releases = [published('v1.3.0'), published('v1.4.0')];

    expect(() => startingRelease(releases, own, parseVersion('1.3.0'))).toThrow(
      'PaperStack 1.3.0 is not older than this one (1.3.0), so there is no upgrade from it',
    );
  });
});

describe('upgradeCheckOptions', () => {
  it('builds the images and finds the previous release by default', () => {
    expect(upgradeCheckOptions([])).toEqual({ build: true, from: undefined });
  });

  it('takes --no-build and --from <version>', () => {
    expect(upgradeCheckOptions(['--from', 'v0.12.0', '--no-build'])).toEqual({
      build: false,
      from: parseVersion('0.12.0'),
    });
  });

  it('refuses --from without a version, and anything else', () => {
    expect(() => upgradeCheckOptions(['--from'])).toThrow(
      'Usage: pnpm upgrade-check [--no-build] [--from <version>]',
    );
    expect(() => upgradeCheckOptions(['--build'])).toThrow('Usage: pnpm upgrade-check');
    expect(() => upgradeCheckOptions(['--from', 'latest'])).toThrow(
      '"latest" is not a release version like 1.2.3',
    );
  });
});

describe('snapshotDifferences', () => {
  const lease = {
    id: 'd1',
    title: 'Lease',
    tags: ['Contracts'],
    folder: 'Home',
    versions: [{ number: 1, fileName: 'lease.pdf', sha256: 'aaa' }],
  };

  it('finds none when the two snapshots are the same', () => {
    expect(snapshotDifferences({ documents: [lease] }, { documents: [{ ...lease }] })).toEqual([]);
  });

  it('names each value that changed, where it is, before and after', () => {
    const after = {
      documents: [
        {
          ...lease,
          folder: null,
          versions: [{ number: 1, fileName: 'lease.pdf', sha256: 'bbb' }],
        },
      ],
    };

    expect(snapshotDifferences({ documents: [lease] }, after)).toEqual([
      'documents[0].folder: before "Home", after null',
      'documents[0].versions[0].sha256: before "aaa", after "bbb"',
    ]);
  });

  it('names what is only before or only after', () => {
    const before = { documents: [lease, { ...lease, id: 'd2' }] };
    const after = { documents: [{ ...lease, tags: ['Contracts', 'Scans'] }] };

    expect(snapshotDifferences(before, after)).toEqual([
      'documents[0].tags[1]: before missing, after "Scans"',
      'documents[1]: before {"id":"d2","title":"Lease","tags":["Contracts"],"folder":"Home","versions":[{"number":1,"fileName":"lease.pdf","sha256":"aaa"}]}, after missing',
    ]);
  });
});

describe('upgradeLogProblems', () => {
  const started =
    '{"level":"log","context":"Migrations","message":"Upgrading the database from PaperStack 0.12.0 to PaperStack 0.13.0 (4 steps). This can take a while on a big database: leave PaperStack running."}';
  const ended =
    '{"level":"log","context":"Migrations","message":"Upgraded the database to PaperStack 0.13.0 in less than 1 min."}';
  const log = (...lines: string[]) => ['api-1  | Nest application starting', ...lines].join('\n');

  it('finds none when the api said it upgraded the database, in as many steps as were pending', () => {
    expect(upgradeLogProblems(log(started, ended), '0.13.0', 4)).toEqual([]);
  });

  it('takes the line of a database whose earlier version is not known, and one step', () => {
    const fromUnknown =
      'Upgrading the database from your previous PaperStack to PaperStack 0.13.0 (1 step). This can take a while';

    expect(upgradeLogProblems(log(fromUnknown, ended), '0.13.0', 1)).toEqual([]);
  });

  it('takes no start line that leaves out PaperStack before the version upgraded to', () => {
    const unlike =
      'Upgrading the database from PaperStack 0.12.0 to 0.13.0 (4 steps). This can take a while';

    expect(upgradeLogProblems(log(unlike, ended), '0.13.0', 4)).toEqual([
      'The api log has no "Upgrading the database … to PaperStack 0.13.0 (4 steps)" line',
    ]);
  });

  it('names each line missing, and a wrong step count', () => {
    expect(upgradeLogProblems(log(), '0.13.0', 4)).toEqual([
      'The api log has no "Upgrading the database … to PaperStack 0.13.0 (4 steps)" line',
      'The api log has no "Upgraded the database to PaperStack 0.13.0 in …" line',
    ]);
    expect(upgradeLogProblems(log(started, ended), '0.13.0', 3)).toEqual([
      'The api log has no "Upgrading the database … to PaperStack 0.13.0 (3 steps)" line',
    ]);
  });

  it('finds none with no step pending and no line, and names a line said all the same', () => {
    expect(upgradeLogProblems(log(), '0.13.0', 0)).toEqual([]);
    expect(upgradeLogProblems(log(started, ended), '0.13.0', 0)).toEqual([
      'The api log says it upgraded the database, yet no step was pending',
    ]);
  });
});
