// Runs `pnpm breaking-changes` for real against a throwaway repo holding small sample event catalogue files:
// one committed at a `v*` tag as the last release, one in the working tree as this release. No public API
// file is written, so the `/api/v1` half skips and only the event check (no Docker) has something to judge.
// The major-number rule is checked on the comparison function itself, with hand-written files and versions.
import { beforeEach, describe, expect, it } from 'vitest';

import { allowedBreaksFile } from './allowed-breaks.ts';
import { compareEventCatalogues } from './event-breaks.ts';
import { eventCataloguePath, publicOpenApiPath } from './repo.ts';
import { type ThrowawayRepo, throwawayRepo } from './throwaway-repo.ts';
import { parseVersion } from './version.ts';
import { versionsPagePath } from './versions-page.ts';

type Schema = Record<string, unknown>;

interface SampleEvent {
  name?: string;
  version?: number;
  noLongerSent?: boolean;
  replacedBy?: number;
  deprecated?: { use: number; since: string };
  experimental?: true;
  /** The event's data fields; all of them are required unless `optional` names them. */
  data?: Record<string, Schema>;
  optional?: string[];
}

const documentData: Record<string, Schema> = {
  versionId: { type: 'string', format: 'uuid' },
  title: { type: 'string' },
  pages: { type: 'integer' },
  state: { type: 'string', enum: ['active', 'trashed'] },
};

/** A catalogue file shaped like `pnpm api:types` writes it, holding `events` (by default document.created v1). */
function catalogue(...events: SampleEvent[]): string {
  const listed = (events.length === 0 ? [{}] : events).map(
    ({
      name = 'document.created',
      version = 1,
      noLongerSent = false,
      data = documentData,
      optional = [],
      ...marks
    }) => ({
      name,
      version,
      noLongerSent,
      ...marks,
      meaning: 'Something happened',
      schema: {
        allOf: [{ $ref: '#/$defs/EventEnvelope' }],
        type: 'object',
        properties: {
          name: { const: name },
          version: { const: version },
          data: {
            type: 'object',
            properties: data,
            required: Object.keys(data).filter((field) => !optional.includes(field)),
          },
        },
        required: ['data'],
      },
    }),
  );
  const envelope = {
    type: 'object',
    properties: { id: { type: 'string' }, name: { type: 'string' } },
    required: ['id', 'name'],
  };
  return `${JSON.stringify({ $defs: { EventEnvelope: envelope }, events: listed }, null, 2)}\n`;
}

let repo: ThrowawayRepo;

function releaseV010(...events: SampleEvent[]): void {
  repo.write(eventCataloguePath, catalogue(...events));
  repo.release('v0.1.0');
}

function thisRelease(...events: SampleEvent[]): { status: number | null; output: string } {
  repo.write(eventCataloguePath, catalogue(...events));
  return repo.breakingChanges();
}

const withoutTitle = Object.fromEntries(
  Object.entries(documentData).filter(([field]) => field !== 'title'),
);

beforeEach(() => {
  repo = throwawayRepo();
});

describe('pnpm breaking-changes on the event catalogue', () => {
  it('fails on a removed field and names it', () => {
    releaseV010();

    const { status, output } = thisRelease({ data: withoutTitle });
    expect(status).toBe(1);
    expect(output).toContain(`comparing ${eventCataloguePath} with v0.1.0's`);
    expect(output).toContain('document.created v1: removed or renamed the field `data.title`');
    expect(output).toContain('A released event shape never breaks');
  });

  it('fails on a renamed field', () => {
    releaseV010();

    const { status, output } = thisRelease({ data: { ...withoutTitle, name: { type: 'string' } } });
    expect(status).toBe(1);
    expect(output).toContain('document.created v1: removed or renamed the field `data.title`');
  });

  it('fails on a retyped field', () => {
    releaseV010();

    const { status, output } = thisRelease({
      data: { ...documentData, pages: { type: 'string' } },
    });
    expect(status).toBe(1);
    expect(output).toContain(
      'document.created v1: changed the type of `data.pages` from integer to string',
    );
  });

  it('fails on a field that may now be missing', () => {
    releaseV010();

    const { status, output } = thisRelease({ optional: ['title'] });
    expect(status).toBe(1);
    expect(output).toContain('document.created v1: the field `data.title` may now be missing');
  });

  it('fails on a field that may now be empty', () => {
    releaseV010();

    const { status, output } = thisRelease({
      data: { ...documentData, title: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
    });
    expect(status).toBe(1);
    expect(output).toContain('document.created v1: the field `data.title` may now be empty (null)');
  });

  it('fails on a removed list value', () => {
    releaseV010();

    const { status, output } = thisRelease({
      data: { ...documentData, state: { type: 'string', enum: ['active'] } },
    });
    expect(status).toBe(1);
    expect(output).toContain(
      'document.created v1: removed the list value `trashed` from `data.state`',
    );
  });

  it('passes a new field, in data or in its changes', () => {
    releaseV010();

    const { status, output } = thisRelease({
      data: {
        ...documentData,
        folderId: { type: 'string' },
        changes: { type: 'object', properties: { title: { type: 'string' } } },
      },
    });
    expect(output).toContain(`no breaking event changes since v0.1.0.`);
    expect(status).toBe(0);
  });

  it('passes a new list value with a warning', () => {
    releaseV010();

    const { status, output } = thisRelease({
      data: { ...documentData, state: { type: 'string', enum: ['active', 'trashed', 'archived'] } },
    });
    expect(status).toBe(0);
    expect(output).toContain(
      'warning: Events: document.created v1: new list value `archived` in `data.state` (readers must ignore list values they don',
    );
  });

  it('passes a new event name, and a new version beside an old one', () => {
    releaseV010();

    const { status, output } = thisRelease(
      { noLongerSent: true },
      { version: 2, data: withoutTitle },
      { name: 'document.trashed' },
    );
    expect(output).toContain('no breaking event changes since v0.1.0.');
    expect(status).toBe(0);
  });

  it('fails on a dropped version, even of a name still sent', () => {
    releaseV010({}, { version: 2 });

    const { status, output } = thisRelease({ version: 2 });
    expect(status).toBe(1);
    expect(output).toContain('Events: document.created v1: gone from the catalogue');
  });

  it('fails on an event name no longer sent that is not in the allowed-breaks file', () => {
    releaseV010({}, { name: 'document.trashed' });

    const { status, output } = thisRelease({}, { name: 'document.trashed', noLongerSent: true });
    expect(status).toBe(1);
    expect(output).toContain('document.trashed is no longer sent');
    expect(output).toContain(allowedBreaksFile);
  });

  it('passes an event name no longer sent, its shape kept, when the allowed-breaks file lists it', () => {
    releaseV010({}, { name: 'document.trashed' });
    repo.write(
      allowedBreaksFile,
      '# Notes.\nEvent document.trashed is no longer sent. Reason: trashing became a state change.\n',
    );
    repo.write(
      versionsPagePath,
      '## Allowed breaks and deprecations\n\n- 0.2: `document.trashed` is no longer sent.\n',
    );

    const { status, output } = thisRelease({}, { name: 'document.trashed', noLongerSent: true });
    expect(output).toContain(
      `document.trashed is no longer sent (allowed by ${allowedBreaksFile})`,
    );
    expect(status).toBe(0);
  });

  it('still fails an event name listed in the allowed-breaks file whose shapes are gone', () => {
    releaseV010({}, { name: 'document.trashed' });
    repo.write(
      allowedBreaksFile,
      'Event document.trashed is no longer sent. Reason: trashing became a state change.\n',
    );

    const { status, output } = thisRelease({});
    expect(status).toBe(1);
    expect(output).toContain('Events: document.trashed v1: gone from the catalogue');
  });

  it('still fails a shape break of an event listed in the allowed-breaks file', () => {
    releaseV010();
    repo.write(
      allowedBreaksFile,
      'Event document.created is no longer sent. Reason: trying to excuse a shape break.\n',
    );

    const { status, output } = thisRelease({ data: withoutTitle });
    expect(status).toBe(1);
    expect(output).toContain('document.created v1: removed or renamed the field `data.title`');
  });

  it('fails on a break in the envelope every event shares', () => {
    releaseV010();
    const changed = catalogue().replace(
      '"id": {\n          "type": "string"',
      '"id": {\n          "type": "integer"',
    );
    repo.write(eventCataloguePath, changed);

    const { status, output } = repo.breakingChanges();
    expect(status).toBe(1);
    expect(output).toContain(
      'the envelope every event shares: changed the type of `id` from string to integer',
    );
  });

  it('passes a plugin doer added to the envelope: a new list value and a new field that may be empty', () => {
    /** The catalogue with an envelope whose doer is one of `kinds`, with `fields` beside its user id. */
    const withDoer = (kinds: string[], fields: Record<string, Schema> = {}) => {
      const file = JSON.parse(catalogue()) as { $defs: { EventEnvelope: Schema } };
      const envelope = file.$defs.EventEnvelope as { properties: Schema; required: string[] };
      envelope.properties.doer = {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: kinds },
          userId: { anyOf: [{ type: 'string' }, { type: 'null' }] },
          ...fields,
        },
        required: ['kind', 'userId', ...Object.keys(fields)],
      };
      envelope.required.push('doer');
      return `${JSON.stringify(file, null, 2)}\n`;
    };
    repo.write(eventCataloguePath, withDoer(['person', 'system', 'not_signed_in']));
    repo.release('v0.1.0');
    repo.write(
      eventCataloguePath,
      withDoer(['person', 'plugin', 'system', 'not_signed_in'], {
        pluginName: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      }),
    );

    const { status, output } = repo.breakingChanges();
    expect(status).toBe(0);
    expect(output).toContain('new list value `plugin` in `doer.kind`');
  });

  it('skips with a notice when there is no earlier release', () => {
    const { status, output } = thisRelease({});
    expect(status).toBe(0);
    expect(output).toContain('no earlier v* release');
  });

  it('skips with a notice when the last release has no event catalogue file', () => {
    repo.release('v0.1.0');
    repo.commit('Work after the release');

    const { status, output } = thisRelease({ data: withoutTitle });
    expect(status).toBe(0);
    expect(output).toContain(`v0.1.0 has no ${eventCataloguePath}`);
  });
});

describe('pnpm breaking-changes --without-docker (as pnpm check runs it)', () => {
  it('runs the event comparison and leaves the /api/v1 comparison to the release', () => {
    repo.write(publicOpenApiPath, '{ "paths": { "/api/v1/documents": {} } }\n');
    releaseV010();
    repo.write(publicOpenApiPath, '{ "paths": {} }\n');

    repo.write(eventCataloguePath, catalogue({ data: withoutTitle }));

    const { status, output } = repo.breakingChanges('--without-docker');
    expect(status).toBe(1);
    expect(output).toContain(`comparing ${eventCataloguePath} with v0.1.0's`);
    expect(output).toContain(
      'Events: document.created v1: removed or renamed the field `data.title`',
    );
    expect(output).not.toContain(publicOpenApiPath);
  });
});

describe('the event comparison under the major-number rule', () => {
  const stopTrashed =
    'Event document.trashed is no longer sent. Reason: trashing became a state.\n';

  /** Compares a release sending document.trashed with one that no longer sends it, `compared` to `current`. */
  function dropTrashed(compared: string, current: string) {
    return compareEventCatalogues({
      released: catalogue({}, { name: 'document.trashed' }),
      current: catalogue({}, { name: 'document.trashed', noLongerSent: true }),
      allowedBreaks: stopTrashed,
      versions: { compared: parseVersion(compared), current: parseVersion(current) },
    });
  }

  it.each([
    ['0.3.0', '0.4.0'],
    ['0.9.0', '1.0.0'],
    ['1.4.0', '2.0.0'],
  ])('accepts a line excusing an event no longer sent from %s to %s', (compared, current) => {
    const { breaks, notes } = dropTrashed(compared, current);
    expect(breaks).toEqual([]);
    expect(notes).toEqual([
      `document.trashed is no longer sent (allowed by ${allowedBreaksFile}).`,
    ]);
  });

  it('refuses that line from 1.0.0 to 1.1.0, so the event no longer sent fails too', () => {
    const { breaks } = dropTrashed('1.0.0', '1.1.0');
    expect(breaks.map(({ promise, place }) => `${promise}: ${place}`)).toEqual([
      `Events: ${allowedBreaksFile} line 1`,
      'Events: document.trashed',
    ]);
    expect(breaks[0]?.change).toContain('excuses a real break');
    expect(breaks[0]?.todo).toContain('A real break waits for the next major');
  });

  it.each([
    ['0.3.0', '0.4.0'],
    ['1.4.0', '2.0.0'],
  ])('refuses an event shape break from %s to %s, even with a line for it', (compared, current) => {
    const { breaks } = compareEventCatalogues({
      released: catalogue(),
      current: catalogue({ data: withoutTitle }),
      allowedBreaks: 'Event document.created is no longer sent. Reason: excusing a shape break.\n',
      versions: { compared: parseVersion(compared), current: parseVersion(current) },
    });
    expect(breaks).toEqual([
      {
        promise: 'Events',
        place: 'document.created v1',
        change: 'removed or renamed the field `data.title`',
        todo: expect.stringContaining('A released event shape never breaks') as unknown,
      },
    ]);
  });
});

describe('the event comparison in 1.x: a sent version never stops being sent', () => {
  /** Compares `released` with `current` catalogue files, under `allowedBreaks`, from `compared` to `current`. */
  function compare(
    released: SampleEvent[],
    current: SampleEvent[],
    { from = '1.0.0', to = '1.1.0', allowedBreaks = '' } = {},
  ) {
    return compareEventCatalogues({
      released: catalogue(...released),
      current: catalogue(...current),
      allowedBreaks,
      versions: { compared: parseVersion(from), current: parseVersion(to) },
    });
  }

  const places = (findings: ReturnType<typeof compare>) =>
    findings.breaks.map(({ promise, place, change }) => `${promise}: ${place}: ${change}`);

  it.each([
    ['a real-break line', 'Event document.created is no longer sent. Reason: not needed.'],
    ['a false-alarm line', 'Event document.created is no longer sent. Not a break, because x.'],
    ['a security line', 'Event document.created is no longer sent. Security fix: leaks titles.'],
  ])('fails a version going from sent to no longer sent, even with %s', (_, line) => {
    const findings = compare([{}, { version: 2 }], [{}, { version: 2, noLongerSent: true }], {
      allowedBreaks: `${line}\n`,
    });
    expect(places(findings)).toEqual([
      `Events: ${allowedBreaksFile} line 1: ${findings.breaks[0]?.change ?? ''}`,
      'Events: document.created v2: no longer sent',
    ]);
    expect(findings.breaks[1]?.todo).toContain('sent until 2.0');
    expect(findings.breaks[1]?.todo).toContain('raises the major');
    expect(findings.notes).toEqual([]);
  });

  it('fails an event name no longer sent at all, from 1.4.0 to 1.5.0', () => {
    const findings = compare([{}], [{ noLongerSent: true }], { from: '1.4.0', to: '1.5.0' });
    expect(places(findings)).toEqual(['Events: document.created: no longer sent']);
    expect(findings.breaks[0]?.todo).toContain('sent until 2.0');
  });

  it('fails a sent version leaving the catalogue, even with a line for it', () => {
    const findings = compare([{}, { version: 2 }], [{ version: 2 }], {
      allowedBreaks: 'Event document.created is no longer sent. Not a break, because x.\n',
    });
    expect(places(findings)).toEqual([
      `Events: ${allowedBreaksFile} line 1: ${findings.breaks[0]?.change ?? ''}`,
      'Events: document.created v1: gone from the catalogue',
    ]);
  });

  it.each([
    ['replaced by version 2', { replacedBy: 2 }],
    ['deprecated', { deprecated: { use: 2, since: '1.1' } }],
  ])('passes a version marked %s: it is still sent', (_, marks) => {
    const findings = compare([{}], [{ ...marks }, { version: 2, data: withoutTitle }]);
    expect(findings.breaks).toEqual([]);
  });

  it('keeps a version already marked no longer sent in 0.x as it is', () => {
    const findings = compare(
      [{ noLongerSent: true }, { version: 2 }],
      [{ noLongerSent: true }, { version: 2 }],
    );
    expect(findings.breaks).toEqual([]);
  });

  it('lets a release that raises the major stop sending a version, with its line', () => {
    const findings = compare([{}], [{ noLongerSent: true }], {
      from: '1.4.0',
      to: '2.0.0',
      allowedBreaks: 'Event document.created is no longer sent. Reason: replaced.\n',
    });
    expect(findings.breaks).toEqual([]);
  });

  it.each([
    ['0.3.0', '0.4.0'],
    ['1.0.0', '1.1.0'],
  ])('skips every change to an experimental entry from %s to %s', (from, to) => {
    const trial = { name: 'document.tried', experimental: true as const };
    const findings = compare(
      [{}, trial],
      [{}, { ...trial, data: withoutTitle, noLongerSent: true }],
      {
        from,
        to,
      },
    );
    expect(findings.breaks).toEqual([]);
    expect(compare([{}, trial], [{}], { from, to }).breaks).toEqual([]);
  });
});

describe('the event comparison in 0.x: a no-longer-sent line still works', () => {
  const released = catalogue({}, { version: 2 });
  const current = catalogue({ noLongerSent: true }, { version: 2, noLongerSent: true });
  const versions = { compared: parseVersion('0.3.0'), current: parseVersion('0.4.0') };

  it('passes an event name no longer sent with its line', () => {
    const { breaks } = compareEventCatalogues({
      released,
      current,
      allowedBreaks: 'Event document.created is no longer sent. Reason: not needed.\n',
      versions,
    });
    expect(breaks).toEqual([]);
  });

  it('fails it without the line, saying what to do', () => {
    const { breaks } = compareEventCatalogues({ released, current, allowedBreaks: '', versions });
    expect(breaks.map(({ place, change }) => `${place}: ${change}`)).toEqual([
      'document.created: no longer sent',
    ]);
    expect(breaks[0]?.todo).toContain('Keep sending document.created');
    expect(breaks[0]?.todo).toContain('Event document.created is no longer sent. Reason: <why>.');
  });
});
