import { z } from 'zod';
import { EventCatalogue } from '../events/event-catalogue.js';
import { eventShape, type EventShape } from '../events/event-shape-parts.js';
import { eventCatalogue } from '../events/event-shapes.js';
import { SentEvents } from '../events/sent-events.js';

// The api's own events with one name sent in two versions side by side (see the ADR on every sent
// event version being kept until 2.0), as no real event is yet: `document.updated` gets a made-up
// version 1, holding only the names of the fields that changed, replaced by version 2, the api's
// own `document.updated` shape. Services pass version 2's data as they do today, and version 1 is
// built from it.

/** The made-up version 1 of `document.updated`: the names of the fields that changed. */
const fieldsChanged = eventShape({
  subject: 'document',
  meaning: 'A document was changed: the names of the fields that changed.',
  data: z.strictObject({ fields: z.array(z.string()) }),
  example: { fields: ['title'] },
});

/** `document.updated` version 1's data, as built from version 2's (the change). */
const fieldsOf = (newest: { changes: Record<string, unknown> }) => ({
  fields: Object.keys(newest.changes),
});

/**
 * The api's events, `document.updated` sent in version 1 (replaced by version 2, built by `build`)
 * and version 2 (the api's own).
 */
export function twoVersionsSent(
  build: (newest: { changes: Record<string, unknown> }) => unknown = fieldsOf,
): SentEvents {
  const shapes: Record<string, [EventShape, ...EventShape[]]> = {};
  for (const { name, shape } of eventCatalogue.all()) {
    shapes[name] = [...(shapes[name] ?? []), shape] as [EventShape, ...EventShape[]];
  }
  const replaced: EventShape = { ...fieldsChanged, replacedBy: 2, build };
  shapes['document.updated'] = [replaced, ...(shapes['document.updated'] ?? [])];
  return new SentEvents(new EventCatalogue(shapes));
}
