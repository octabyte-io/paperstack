import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { publishedSchemaAccepts } from '../testing/event-catalogue.js';
import { EventCatalogue, eventsSent } from './event-catalogue.js';
import { type EventCatalogueFile, eventCatalogueFile } from './event-catalogue-file.js';
import { changesOf, eventShape } from './event-shape-parts.js';
import { eventCatalogue } from './event-shapes.js';

// The committed event catalogue file (see the ADR on released event shapes never breaking): one
// open JSON Schema per event name and version, with its meaning, the activities that send it and
// an example, which the release check compares with the last release's.

const renamedV1 = eventShape({
  subject: 'document',
  meaning: 'A test thing was renamed.',
  data: z.strictObject({ name: z.string() }),
  example: { name: 'Invoice April' },
});
const renamedV2 = eventShape({
  subject: 'document',
  meaning: 'A test thing was renamed, from one name to another.',
  data: z.strictObject({ changes: changesOf({ name: z.string() }) }),
  example: { changes: { name: { from: 'Invoice March', to: 'Invoice April' } } },
});
const testCatalogue = new EventCatalogue({ 'test.renamed': [renamedV1, renamedV2] });
const sentByEdits = { 'document.edited': 'test.renamed' };

/** A build keeping the change as it is, for a replaced version whose data the tests never read. */
const kept = (newest: never) => newest;

describe('the event catalogue file', () => {
  it('marks every version below the newest "no longer sent", and the newest not', () => {
    const file = eventCatalogueFile(testCatalogue, sentByEdits);

    expect(
      file.events.map(({ name, version, noLongerSent }) => ({ name, version, noLongerSent })),
    ).toEqual([
      { name: 'test.renamed', version: 1, noLongerSent: true },
      { name: 'test.renamed', version: 2, noLongerSent: false },
    ]);
  });

  it('records the version still sent as the one sent at 1.0, not one no longer sent', () => {
    const file = eventCatalogueFile(testCatalogue, sentByEdits);

    expect(file.events.map(({ version, sentAt1_0 }) => ({ version, sentAt1_0 }))).toEqual([
      { version: 1, sentAt1_0: false },
      { version: 2, sentAt1_0: true },
    ]);
  });

  it('keeps a version marked "replaced by version N" sent, next to the newer one', () => {
    const renamedV3 = { ...renamedV2, meaning: 'A test thing was renamed, third shape.' };
    const catalogue = new EventCatalogue({
      'test.renamed': [renamedV1, { ...renamedV2, replacedBy: 3, build: kept }, renamedV3],
    });
    const file = eventCatalogueFile(catalogue, sentByEdits);
    const sent = eventsSent(catalogue, sentByEdits);

    expect(
      file.events.map(({ version, noLongerSent, replacedBy, sentAt1_0 }) => ({
        version,
        noLongerSent,
        replacedBy,
        sentAt1_0,
      })),
    ).toEqual([
      { version: 1, noLongerSent: true, replacedBy: undefined, sentAt1_0: false },
      { version: 2, noLongerSent: false, replacedBy: 3, sentAt1_0: true },
      { version: 3, noLongerSent: false, replacedBy: undefined, sentAt1_0: false },
    ]);
    expect(sent.versionsStillSent('test.renamed')).toEqual([2, 3]);
    expect(sent.versionSentAt1_0('test.renamed')).toBe(2);
    expect(sent.versionSentAt1_0('test.unknown')).toBeUndefined();
  });

  it('writes the experimental and deprecated marks only on the versions that carry them', () => {
    const catalogue = new EventCatalogue({
      'test.renamed': [
        { ...renamedV1, replacedBy: 2, build: kept, deprecated: { use: 2, since: '1.3' } },
        { ...renamedV2, experimental: true },
      ],
    });
    const [v1, v2] = eventCatalogueFile(catalogue, sentByEdits).events;

    expect(v1).toMatchObject({ noLongerSent: false, deprecated: { use: 2, since: '1.3' } });
    expect(v1).not.toHaveProperty('experimental');
    expect(v2).toMatchObject({ experimental: true });
    expect(v2).not.toHaveProperty('deprecated');
    expect(v2).not.toHaveProperty('replacedBy');
  });

  it('has a plugin hear the version its entry names, and for a bare name the one sent at 1.0 (on 0.x, the newest)', () => {
    const renamedV3 = { ...renamedV2, meaning: 'A test thing was renamed, third shape.' };
    const sent = eventsSent(
      new EventCatalogue({
        'test.renamed': [renamedV1, { ...renamedV2, replacedBy: 3, build: kept }, renamedV3],
      }),
      sentByEdits,
    );

    expect(sent.versionHeard('test.renamed', 2, 0)).toBe(2);
    expect(sent.versionHeard('test.renamed', undefined, 0)).toBe(3);
    expect(sent.versionHeard('test.renamed', undefined, 1)).toBe(2);
    expect(sent.versionHeard('test.unknown', undefined, 1)).toBeUndefined();
  });

  it('refuses a mark that names no other version of the event', () => {
    const catalogueOf = (marked: object) =>
      new EventCatalogue({ 'test.renamed': [{ ...renamedV1, ...marked }, renamedV2] });

    expect(() => catalogueOf({ replacedBy: 1 })).toThrow(
      'test.renamed version 1 is replaced by version 1, which is not a newer version of it',
    );
    expect(() => catalogueOf({ replacedBy: 3 })).toThrow(/replaced by version 3/);
    expect(() => catalogueOf({ replacedBy: 2 })).toThrow(
      'test.renamed version 1 is replaced by version 2, so it is still sent, yet it has no build to make its data from the change',
    );
    expect(() => catalogueOf({ deprecated: { use: 5, since: '1.2' } })).toThrow(
      'test.renamed version 1 is deprecated for version 5, which is no other version of it',
    );
  });

  it('says which activities send each event, following the activity → event list', () => {
    const sentBy = (sends: Record<string, string | null>) =>
      eventCatalogueFile(testCatalogue, sends).events.map((entry) => entry.sentBy);

    expect(sentBy({ 'document.edited': 'test.renamed', 'document.moved': null })).toEqual([
      'Sent when an audit entry records document edited.',
      'Sent when an audit entry records document edited.',
    ]);
    expect(
      sentBy({ 'document.edited': 'test.renamed', 'document.deleted_for_good': 'test.renamed' })[1],
    ).toBe('Sent when an audit entry records document edited or document deleted for good.');
  });

  it('marks every version of a name no activity sends "no longer sent"', () => {
    const file = eventCatalogueFile(testCatalogue, { 'document.edited': null });

    expect(file.events.map(({ noLongerSent, sentBy }) => ({ noLongerSent, sentBy }))).toEqual([
      { noLongerSent: true, sentBy: 'No activity sends it any more.' },
      { noLongerSent: true, sentBy: 'No activity sends it any more.' },
    ]);
  });

  it('holds each version’s meaning and an example event that passes its published schema', () => {
    const file = eventCatalogueFile(testCatalogue, sentByEdits);
    const newest = file.events[1];

    expect(newest).toMatchObject({
      meaning: 'A test thing was renamed, from one name to another.',
      activities: ['document.edited'],
      example: { name: 'test.renamed', version: 2, data: renamedV2.example },
    });
    expect(publishedSchemaAccepts(file, 'test.renamed', 2, newest?.example)).toBe(true);
    expect(
      publishedSchemaAccepts(file, 'test.renamed', 2, { ...newest?.example, version: 1 }),
    ).toBe(false);
    expect(
      publishedSchemaAccepts(file, 'test.renamed', 2, { ...newest?.example, data: { name: 'x' } }),
    ).toBe(false);
  });

  it('publishes open schemas, so a reader ignores fields it doesn’t know', () => {
    const file = eventCatalogueFile(testCatalogue, sentByEdits);
    const example = file.events[1]?.example;
    const grown = {
      ...example,
      newEnvelopeField: true,
      subject: { ...example?.subject, newSubjectField: 'x' },
      data: { changes: { name: { from: 'a', to: 'b', newChangeField: 1 } }, newField: 1 },
    };

    expect(publishedSchemaAccepts(file, 'test.renamed', 2, grown)).toBe(true);
  });

  it('is committed with an entry for every event name and version that has a shape', () => {
    const committed = JSON.parse(
      readFileSync(new URL('../../event-catalogue.json', import.meta.url), 'utf8'),
    ) as EventCatalogueFile;

    expect(committed.events.map(({ name, version }) => `${name} ${String(version)}`)).toEqual(
      eventCatalogue.all().map(({ name, version }) => `${name} ${String(version)}`),
    );
    for (const entry of committed.events) {
      expect(entry.meaning).not.toBe('');
      expect(entry.sentBy).toMatch(/^Sent when an audit entry records /);
      expect(publishedSchemaAccepts(committed, entry.name, entry.version, entry.example)).toBe(
        true,
      );
    }
  });
});
