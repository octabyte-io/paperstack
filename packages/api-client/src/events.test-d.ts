// Type tests: the `PaperStackEvent` type a script types the events it handles with, checked by the
// TypeScript compiler.
import { describe, expectTypeOf, it } from 'vitest';

import type { EventFrom } from './events.js';
import type { PaperStackEvent, PaperStackEventVersion } from './index.js';

/** Reads a field, whatever its type: only reading a field the event lacks can fail. */
const read = (value: unknown) => value;

describe('PaperStackEvent', () => {
  it("narrows by name in a script's switch, so reading another event's field is a type error", () => {
    // What a script's handler does with an event: reads only the fields its name has.
    const handle = (event: PaperStackEvent): string => {
      switch (event.name) {
        case 'folder.moved':
          expectTypeOf(event.data.changes.parentId).toEqualTypeOf<{
            from: string | null;
            to: string | null;
          }>();
          // @ts-expect-error: a folder move carries no version id (document.created has one)
          read(event.data.versionId);
          return event.data.changes.parentId.from ?? 'top';
        case 'document.created':
          expectTypeOf(event.data.versionId).toEqualTypeOf<string>();
          // @ts-expect-error: a new document carries no changes (folder.moved has them)
          read(event.data.changes);
          return event.data.versionId;
        case 'option.created':
          expectTypeOf(event.subject.kind).toEqualTypeOf<'option'>();
          // @ts-expect-error: a new option carries no changes (option.updated has them)
          read(event.data.changes);
          return event.data.fieldId;
        default:
          return event.subject.id;
      }
    };
    expectTypeOf(handle).returns.toBeString();
  });

  it('is one union of every event, told apart by name, each with the shared envelope fields', () => {
    expectTypeOf<PaperStackEvent>().toHaveProperty('auditEntryId');
    expectTypeOf<PaperStackEvent['name']>().toExtend<string>();
    expectTypeOf<'folder.moved'>().toExtend<PaperStackEvent['name']>();
    expectTypeOf<'membership.created'>().toExtend<PaperStackEvent['name']>();
    // @ts-expect-error: no event has this name
    expectTypeOf<'folder.renamed'>().toExtend<PaperStackEvent['name']>();
  });

  it('picks one event by name, at its latest version', () => {
    type Moved = PaperStackEvent<'folder.moved'>;
    expectTypeOf<Moved['name']>().toEqualTypeOf<'folder.moved'>();
    expectTypeOf<Moved['version']>().toEqualTypeOf<1>();
    expectTypeOf<Moved['subject']['kind']>().toEqualTypeOf<'folder'>();
    expectTypeOf<Moved['data']['changes']['parentId']['to']>().toEqualTypeOf<string | null>();
    expectTypeOf<Moved>().toExtend<PaperStackEvent>();
  });

  it('names every version of an event the catalogue lists', () => {
    expectTypeOf<PaperStackEventVersion<'document.created'>>().toEqualTypeOf<1>();
    expectTypeOf<
      PaperStackEvent<'document.created', PaperStackEventVersion<'document.created'>>
    >().toEqualTypeOf<PaperStackEvent<'document.created'>>();
  });

  it('pins a version the catalogue has, and refuses one it has not', () => {
    expectTypeOf<PaperStackEvent<'document.moved', 1>>().toEqualTypeOf<
      PaperStackEvent<'document.moved'>
    >();
    // @ts-expect-error: document.moved has no version 9
    expectTypeOf<PaperStackEvent<'document.moved', 9>>().toBeObject();
    // @ts-expect-error: no event has this name
    expectTypeOf<PaperStackEvent<'folder.renamed'>>().toBeObject();
  });

  // No real event has two versions yet, so a catalogue fixture shows how versions are picked: the
  // latest is the highest version, even when an older one is the only one still sent.
  type Catalogue = {
    'thing.moved': {
      latest: 2;
      versions: {
        1: { name: 'thing.moved'; version: 1; data: { to: string } };
        2: { name: 'thing.moved'; version: 2; data: { to: { id: string } } };
      };
    };
    'thing.made': {
      latest: 1;
      versions: { 1: { name: 'thing.made'; version: 1; data: { at: string } } };
    };
  };

  it('defaults to the latest version and pins an older one when asked', () => {
    expectTypeOf<EventFrom<Catalogue, 'thing.moved'>['data']>().toEqualTypeOf<{
      to: { id: string };
    }>();
    expectTypeOf<EventFrom<Catalogue, 'thing.moved', 1>['data']>().toEqualTypeOf<{
      to: string;
    }>();
    expectTypeOf<EventFrom<Catalogue, 'thing.moved', 2>['version']>().toEqualTypeOf<2>();
  });

  it('makes the union of every version of a name when given every version', () => {
    expectTypeOf<
      EventFrom<Catalogue, 'thing.moved', keyof Catalogue['thing.moved']['versions']>['data']
    >().toEqualTypeOf<{ to: string } | { to: { id: string } }>();
  });

  it('makes the whole union of each name at its own latest version', () => {
    expectTypeOf<EventFrom<Catalogue>['version']>().toEqualTypeOf<1 | 2>();
    expectTypeOf<
      Extract<EventFrom<Catalogue>, { name: 'thing.made' }>['version']
    >().toEqualTypeOf<1>();
    expectTypeOf<
      Extract<EventFrom<Catalogue>, { name: 'thing.moved' }>['version']
    >().toEqualTypeOf<2>();
  });
});
