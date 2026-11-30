import { z } from 'zod';
import { type EventCatalogue, eventsSent } from './event-catalogue.js';
import type { EventShape } from './event-shape-parts.js';
import { EventEnvelope, exampleEvent } from './event-shapes.js';

// The event catalogue file (see the ADR on released event shapes never breaking): every event name
// and version that has a shape, as an open JSON Schema with its meaning, the activities that send
// it and an example. Generated from the shapes and the activity → event list by `pnpm api:types`,
// committed, and compared with the last release's file by the release check.

type JsonSchema = Record<string, unknown>;

/** Where each event's schema points for the envelope every event shares. */
const envelopeReference = '#/$defs/EventEnvelope';

/**
 * `schema` made open: every object allows fields it doesn't name, so a reader written today keeps
 * reading an event that later grows a field. The recorder's own check stays strict; only the
 * published form is opened.
 */
function opened(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(opened);
  if (typeof schema !== 'object' || schema === null) return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, value]) => !(key === 'additionalProperties' && value === false))
      .map(([key, value]) => [key, opened(value)]),
  );
}

/** `schema` as an open JSON Schema (draft 2020-12, as OpenAPI 3.1 uses). */
function publishedSchemaOf(schema: z.ZodType): JsonSchema {
  const converted = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'output' });
  delete converted.$schema;
  return opened(converted) as JsonSchema;
}

/** An activity in words, such as "document deleted for good" for `document.deleted_for_good`. */
const inWords = (activity: string) => activity.replaceAll(/[._]/g, ' ');

/** The "sent by" line of an event sent by `activities`, from the activity → event list. */
function sentByLine(activities: readonly string[]): string {
  if (activities.length === 0) return 'No activity sends it any more.';
  return `Sent when an audit entry records ${activities.map(inWords).join(' or ')}.`;
}

/** The marks `shape` carries (see {@link EventShape}), each left out when not set. */
const marksOf = ({ replacedBy, experimental, deprecated }: EventShape) => ({
  ...(replacedBy !== undefined && { replacedBy }),
  ...(experimental && { experimental }),
  ...(deprecated && { deprecated: { use: deprecated.use, since: deprecated.since } }),
});

/**
 * The catalogue file of `catalogue`'s shapes, where `sends` is the activity → event list (the
 * event name each activity sends, `null` for none). A version no longer sent (see
 * {@link eventsSent}) is marked so: it stays listed, as stored events and the handlers reading
 * them may still have it. Each version also says whether it is the one sent at 1.0 (the oldest
 * still sent, which a bare name means), and carries its replaced, experimental and
 * deprecated marks when set.
 */
export function eventCatalogueFile(
  catalogue: EventCatalogue,
  sends: Readonly<Record<string, string | null>>,
) {
  const { activitiesSending, stillSent, versionSentAt1_0 } = eventsSent(catalogue, sends);
  return {
    $defs: {
      // Each event pins its own name, so the shared envelope takes any.
      EventEnvelope: publishedSchemaOf(EventEnvelope.extend({ name: z.string() })),
    },
    events: catalogue.all().map(({ name, version, shape }) => {
      const activities = activitiesSending(name);
      return {
        name,
        version,
        noLongerSent: !stillSent(name, version),
        sentAt1_0: versionSentAt1_0(name) === version,
        ...marksOf(shape),
        meaning: shape.meaning,
        sentBy: sentByLine(activities),
        activities,
        example: exampleEvent(name, version, shape),
        schema: {
          allOf: [{ $ref: envelopeReference }],
          type: 'object',
          properties: {
            name: { const: name },
            version: { const: version },
            subject: { type: 'object', properties: { kind: { const: shape.subject } } },
            data: publishedSchemaOf(shape.data),
          },
          required: ['data'],
        },
      };
    }),
  };
}

export type EventCatalogueFile = ReturnType<typeof eventCatalogueFile>;
