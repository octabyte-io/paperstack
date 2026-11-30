import { z } from 'zod';
import { doerKinds } from '../audit/activities.js';
import { EventCatalogue, type EventShapeList } from './event-catalogue.js';
import { accessEventShapes } from './access-event-shapes.js';
import { documentEventShapes } from './document-event-shapes.js';
import { folderEventShapes } from './folder-event-shapes.js';
import { tagFieldEventShapes } from './tag-field-event-shapes.js';
import { peopleEventShapes } from './people-event-shapes.js';
import { organizationEventShapes } from './organization-event-shapes.js';
import { pluginEventShapes } from './plugin-event-shapes.js';
import type { EventShape } from './event-shape-parts.js';
import { eventSubjectKinds } from './event-subject-kinds.js';

// The shapes of events (see the ADR on what an event holds): one envelope every event shares, and
// one data shape per event name and version, each with its meaning and an example, written in each
// area's shapes file and checked by the recorder before saving. Data holds ids and short values
// only, never names, file text, file contents or notes. A stored event is never rewritten, so a
// shape that changes gets a new version next to the old. After changing a shape or the activity →
// event list, run `pnpm api:types` and commit the regenerated `apps/api/event-catalogue.json`.

/**
 * Every event name with its shapes, oldest version first: version `n` is the shape at index
 * `n - 1`. The recorder always sends the newest.
 */
const eventShapes = {
  ...documentEventShapes,
  ...folderEventShapes,
  ...accessEventShapes,
  ...tagFieldEventShapes,
  ...peopleEventShapes,
  ...organizationEventShapes,
  ...pluginEventShapes,
} as const satisfies EventShapeList;

type EventShapes = typeof eventShapes;

/** The event names and versions there are, worked out from the shapes. */
export const eventCatalogue = new EventCatalogue(eventShapes);

/** Every event name, such as `document.created`. */
export type EventName = keyof EventShapes;

export const eventNames = eventCatalogue.names as EventName[];

type NewestOf<Name extends EventName> = EventShapes[Name] extends readonly [
  ...unknown[],
  infer Newest extends EventShape,
]
  ? Newest
  : never;

/** The data `name`'s newest version holds, as a service passes it. */
export type EventData<Name extends EventName> = z.input<NewestOf<Name>['data']>;

/** Most bytes an event's data may take as JSON. */
export const eventDataLimitBytes = 16 * 1024;

/**
 * What every event holds around its data: its id, name and version (a whole number per name),
 * when it happened (its audit entry's moment), the organization, who did it (a person's user id,
 * `null` for anyone else; a plugin's fixed name, `null` for anyone else), what it happened to, and
 * the audit entry that sent it (`null` for one no entry sent).
 */
export const EventEnvelope = z.object({
  id: z.uuid(),
  name: z.enum(eventNames as [EventName, ...EventName[]]),
  version: z.number().int().positive(),
  happenedAt: z.iso.datetime(),
  organizationId: z.uuid(),
  doer: z.object({
    kind: z.enum(doerKinds),
    userId: z.string().nullable(),
    pluginName: z.string().nullable(),
  }),
  subject: z.object({ kind: z.enum(eventSubjectKinds), id: z.string() }),
  auditEntryId: z.uuid().nullable(),
});

/**
 * An example of a whole event of `name` at `version`: its shape's example data in an envelope of
 * made-up ids. Throws when there is no such name or version.
 */
export function exampleEventOf(name: string, version: number) {
  const shape = eventCatalogue.at(name, version);
  if (!shape) throw new Error(`There is no shape for version ${String(version)} of ${name}`);
  return exampleEvent(name, version, shape);
}

/** An example of a whole event of `name` at `version`: `shape`'s example data in an envelope of made-up ids. */
export function exampleEvent(name: string, version: number, shape: EventShape) {
  return {
    id: '0193a6f3-1a2b-7c3d-8e4f-5a6b7c8d9e01',
    name,
    version,
    happenedAt: '2026-03-04T09:30:00.000Z',
    organizationId: '0193a6f0-0a1b-7c2d-8e3f-4a5b6c7d8e02',
    doer: { kind: 'person', userId: '0193a6f0-1b2c-7d3e-8f4a-5b6c7d8e9f03', pluginName: null },
    subject: { kind: shape.subject, id: '0193a6f1-2c3d-7e4f-8a5b-6c7d8e9f0a04' },
    auditEntryId: '0193a6f3-1a2b-7c3d-8e4f-5a6b7c8d9e05',
    data: shape.example,
  };
}

/**
 * A stored event as a handler gets it: the envelope, and data checked against the shape of its
 * name and version (any version of the name: a stored event keeps the shape it was saved with).
 */
export type StoredEvent<Name extends EventName = EventName> = Name extends EventName
  ? Omit<z.infer<typeof EventEnvelope>, 'name'> & {
      name: Name;
      data: z.output<EventShapes[Name][number]['data']>;
    }
  : never;
