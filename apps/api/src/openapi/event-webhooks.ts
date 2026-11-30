import type { OpenAPIObject } from '@nestjs/swagger';
import type { EventCatalogueFile } from '../events/event-catalogue-file.js';

/** The tag every event is listed under, shown after the 13 areas. */
const eventsTag = {
  name: 'Events',
  description:
    'Every event PaperStack sends, one entry per event name and version, with when it is sent, its data and an example. The fields every event shares are explained in the guide’s Events section.',
};

/** `schema` with its references into the catalogue's `$defs` pointed at the document's components. */
const pointedAtComponents = <T>(schema: T): T =>
  JSON.parse(JSON.stringify(schema).replaceAll('"#/$defs/', '"#/components/schemas/')) as T;

type Entry = EventCatalogueFile['events'][number];

/**
 * The description of one event entry: its meaning, when it is sent, its version, and a line for
 * each mark it carries (see the ADR on every sent event version being kept until 2.0).
 */
function descriptionOf(entry: Entry): string {
  const lines = [entry.meaning, entry.sentBy, `Version ${String(entry.version)}.`];
  if (entry.noLongerSent) {
    lines.push(
      'No longer sent: this version stays listed because events stored before it was replaced may still have it.',
    );
  }
  if (entry.replacedBy !== undefined) {
    const newer = String(entry.replacedBy);
    lines.push(
      `Replaced by version ${newer}: this version is still sent, next to version ${newer}. Listen to version ${newer} to get the newer shape.`,
    );
  }
  if (entry.deprecated) {
    lines.push(
      `Deprecated since ${entry.deprecated.since}, use version ${String(entry.deprecated.use)} instead. This version is still sent until PaperStack 2.0.`,
    );
  }
  if (entry.experimental) {
    lines.push('Experimental: it may change or go away in a minor PaperStack release.');
  }
  return lines.join('\n\n');
}

/** What the summary adds after an entry's name and version: whether it is still sent as it is. */
function summaryNote(entry: Entry): string {
  if (entry.noLongerSent) return ' (no longer sent)';
  if (entry.replacedBy !== undefined) return ` (replaced by version ${String(entry.replacedBy)})`;
  return '';
}

/**
 * An entry's marks as the API docs show them: a version no longer sent or deprecated is
 * `deprecated` (a "Deprecated" badge), an experimental one is `x-experimental` with an
 * "Experimental" badge.
 */
function marksOf(entry: Entry) {
  return {
    ...((entry.noLongerSent || entry.deprecated) && { deprecated: true }),
    ...(entry.experimental && {
      'x-experimental': true,
      'x-badges': [{ name: 'Experimental', position: 'before' }],
    }),
  };
}

/**
 * Lists every event name and version of the catalogue `file` as a `webhooks` entry of `document`,
 * under the Events tag after the areas: its meaning and "sent by" line, its open published schema
 * with the shared envelope as a component by reference, and its example. A version no longer sent
 * stays listed, marked so, as do replaced, deprecated and experimental versions, each with its
 * mark. The schemas are the catalogue file's own, so the two never differ.
 */
export function declareEventWebhooks(document: OpenAPIObject, file: EventCatalogueFile): void {
  document.tags = [...(document.tags ?? []), eventsTag];
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, ...pointedAtComponents(file.$defs) },
  };
  const webhooks = Object.fromEntries(
    file.events.map((entry) => [
      `${entry.name} v${String(entry.version)}`,
      {
        post: {
          summary: `${entry.name}, version ${String(entry.version)}${summaryNote(entry)}`,
          description: descriptionOf(entry),
          tags: [eventsTag.name],
          ...marksOf(entry),
          requestBody: {
            content: {
              'application/json': {
                schema: pointedAtComponents(entry.schema),
                example: entry.example,
              },
            },
          },
        },
      },
    ]),
  );
  Object.assign(document, { webhooks });
}
