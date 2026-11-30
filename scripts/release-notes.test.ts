import { describe, expect, it } from 'vitest';

import { allowedBreaks } from './allowed-breaks.ts';
import { draftNotes, previousTag } from './release-notes.ts';
import { parseVersion } from './version.ts';

describe('previousTag', () => {
  it('is the highest version tag below the new version', () => {
    expect(
      previousTag(['v0.1.0', 'v0.2.0', 'v0.10.0', 'v0.1.1', 'junk'], parseVersion('0.10.1')),
    ).toBe('v0.10.0');
    expect(previousTag(['v0.1.0', 'v0.2.0', 'v0.1.1'], parseVersion('0.1.2'))).toBe('v0.1.1');
  });

  it('skips release candidates: notes of 1.0.0 (or of a later rc) cover everything since the last release', () => {
    const tags = ['v0.9.0', 'v1.0.0-rc.1', 'v1.0.0-rc.2'];
    expect(previousTag(tags, parseVersion('1.0.0'))).toBe('v0.9.0');
    expect(previousTag(tags, parseVersion('1.0.0-rc.3'))).toBe('v0.9.0');
  });

  it('is undefined for the first release', () => {
    expect(previousTag([], parseVersion('0.1.0'))).toBeUndefined();
  });
});

describe('draftNotes', () => {
  const commits = [
    { sha: 'a1b2c3d', subject: 'Status page shows the database' },
    { sha: 'e4f5a6b', subject: 'api retries the database connection' },
  ];

  it('lists the commits since the previous tag under the sections to tidy them into', () => {
    expect(
      draftNotes({
        version: '0.2.0',
        previousTag: 'v0.1.0',
        commits,
        apiBreaks: [],
        upgradeSteps: [],
      }),
    ).toBe(
      [
        "## What's new",
        '',
        "<!-- Tidy the commits listed below into What's new, Fixes and Upgrade steps, then delete that list. -->",
        '',
        '## Fixes',
        '',
        '## Changes that may break plugins or scripts',
        '',
        'None.',
        '',
        '## Deprecated',
        '',
        '<!-- Fill in each part deprecated in this release and what to use instead, or write "None.". -->',
        '',
        '## Experimental changes',
        '',
        '<!-- Fill in the changes to experimental parts (they may change in any release), or write "None.". -->',
        '',
        '## Install',
        '',
        'New install: download `compose.yaml` and `env.example` below into a new folder, save `env.example` as `.env`, then follow [Install](https://github.com/octabyte-io/paperstack/blob/v0.2.0/docs/guide/server/install.md).',
        '',
        '## Upgrade steps',
        '',
        'Take a backup first, then upgrade as usual: see [Upgrading](https://github.com/octabyte-io/paperstack/blob/v0.2.0/docs/guide/server/upgrading.md).',
        '',
        'Nothing to do by hand for 0.2.0.',
        '',
        'Skipping versions? Also do the steps of every version in between, oldest first: [Extra steps by version](https://github.com/octabyte-io/paperstack/blob/v0.2.0/docs/guide/server/upgrading.md#extra-steps-by-version).',
        '',
        '## Commits since v0.1.0',
        '',
        '- Status page shows the database (a1b2c3d)',
        '- api retries the database connection (e4f5a6b)',
        '',
      ].join('\n'),
    );
  });

  it('says "all commits" for the first release', () => {
    expect(
      draftNotes({
        version: '0.1.0',
        previousTag: undefined,
        commits,
        apiBreaks: [],
        upgradeSteps: [],
      }),
    ).toContain('## All commits\n');
  });

  it('lists every real break and security fix line under the breaks heading, leaving out false alarms and notes', () => {
    const notes = draftNotes({
      version: '2.0.0',
      previousTag: 'v1.4.0',
      commits,
      upgradeSteps: [],
      apiBreaks: allowedBreaks(
        [
          '# A note',
          '',
          'GET /api/v1/documents removed the required property `title`. Reason: moved.',
          'Plugin SDK: function definePlugin: removed. Reason: replaced by createPlugin.',
          'Plugin manifest: ui.toolbar: removed. Reason: replaced by document.toolbar.',
          'Event document.trashed is no longer sent. Reason: replaced by document.deleted.',
          'GET /api/v1/files/{id} added the required request header `x-check`. Security fix: closes a download hole.',
          'api client: interface Folder: property color became optional. Not a break, because readers already handle it.',
          'POST /api/v1/tags removed the success status `200`. not a break, because it answers 201.',
        ].join('\n'),
      ),
    });

    expect(notes).toContain(
      [
        '## Changes that may break plugins or scripts',
        '',
        '- GET /api/v1/documents removed the required property `title`. Reason: moved.',
        '- Plugin SDK: function definePlugin: removed. Reason: replaced by createPlugin.',
        '- Plugin manifest: ui.toolbar: removed. Reason: replaced by document.toolbar.',
        '- Event document.trashed is no longer sent. Reason: replaced by document.deleted.',
        '- GET /api/v1/files/{id} added the required request header `x-check`. Security fix: closes a download hole.',
        '',
        '## Deprecated',
      ].join('\n'),
    );
    expect(notes).not.toContain('Not a break');
    expect(notes).not.toContain('not a break');
    expect(notes).not.toContain('A note');
    expect(notes).not.toContain('API changes that may break scripts');
  });

  it('says "None." under the breaks heading when every line is a false alarm', () => {
    const notes = draftNotes({
      version: '1.1.0',
      previousTag: 'v1.0.0',
      commits,
      upgradeSteps: [],
      apiBreaks: allowedBreaks(
        'Events: document.created v1: field x became optional. Not a break, because x.\n',
      ),
    });

    expect(notes).toContain(
      '## Changes that may break plugins or scripts\n\nNone.\n\n## Deprecated',
    );
  });

  it("lists the version's upgrade steps with their links pointing at the guide at the release tag", () => {
    const notes = draftNotes({
      version: '0.9.0',
      previousTag: 'v0.8.0',
      commits,
      apiBreaks: [],
      upgradeSteps: [
        '- **Before you start:** add `SECRETS_KEY`\n  (see [The secrets key](security.md#the-secrets-key)).',
        '- **After it starts:** read [Skipping versions](#skipping-versions), [Search](../user/search.md)\n  and [the releases](https://github.com/octabyte-io/paperstack/releases).',
      ],
    });

    const guide = 'https://github.com/octabyte-io/paperstack/blob/v0.9.0/docs/guide';
    expect(notes).toContain(
      [
        'For 0.9.0:',
        '',
        '- **Before you start:** add `SECRETS_KEY`',
        `  (see [The secrets key](${guide}/server/security.md#the-secrets-key)).`,
        `- **After it starts:** read [Skipping versions](${guide}/server/upgrading.md#skipping-versions), [Search](${guide}/user/search.md)`,
        '  and [the releases](https://github.com/octabyte-io/paperstack/releases).',
        '',
        'Skipping versions?',
      ].join('\n'),
    );
    expect(notes).not.toContain('Nothing to do by hand');
  });
});
