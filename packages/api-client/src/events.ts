// The `PaperStackEvent` type: every event PaperStack sends, read from the event catalogue generated
// from the public OpenAPI file's `webhooks`. Types only: the client holds no event list at run time.
import type { EventVersions } from './events.gen.js';

/** A catalogue's form: each event name's latest version and each version's shape. */
export type Catalogue<C> = { [Name in keyof C]: { latest: number; versions: object } };

/** An object type written out in one piece, so an editor shows its fields, not an intersection. */
export type Flat<T> = { [K in keyof T]: T[K] };

/**
 * The event `Name` of `C` at version `Version` (its latest when left out); for a union of names,
 * the union of each one at its own latest version.
 */
export type EventFrom<
  C extends Catalogue<C>,
  Name extends keyof C = keyof C,
  Version extends number = never,
> = Name extends keyof C
  ? Flat<
      C[Name]['versions'][([Version] extends [never] ? C[Name]['latest'] : Version) &
        keyof C[Name]['versions']]
    >
  : never;

/** Every event name PaperStack sends or has sent. */
export type EventName = keyof EventVersions;

/**
 * An event PaperStack sends, told apart by `name`: `switch (event.name)` narrows it to that event's
 * fields. `PaperStackEvent<'folder.moved'>` is one event at its latest version, and
 * `PaperStackEvent<'document.moved', 1>` pins a version (any version the catalogue still lists,
 * including one no longer sent).
 */
export type PaperStackEvent<
  Name extends EventName = EventName,
  Version extends keyof EventVersions[Name]['versions'] & number = never,
> = EventFrom<EventVersions, Name, Version>;

/**
 * Every version of event `Name` the catalogue lists, such as `1 | 2`: pass it as the version of
 * {@link PaperStackEvent} for the union of them all, as a handler of events saved over time gets.
 */
export type PaperStackEventVersion<Name extends EventName> = keyof EventVersions[Name]['versions'] &
  number;
