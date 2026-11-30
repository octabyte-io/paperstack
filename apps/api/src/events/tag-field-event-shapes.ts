import { z } from 'zod';
import { tagColors } from '../database/schema/index.js';
import { changesOf, eventShape, exampleFieldId, Id } from './event-shape-parts.js';

// The shapes of tag, field and option events, oldest version first per name. Created and deleted
// events carry no starting values (no colour, no type): only the subject's id, and an option's
// field.

const Color = z.enum(tagColors);

/** A place in an order, counting from 1. */
const Place = z.number().int().positive();

export const tagFieldEventShapes = {
  'tag.created': [
    eventShape({
      subject: 'tag',
      meaning: 'A tag was created.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'tag.updated': [
    eventShape({
      subject: 'tag',
      meaning: "A tag's name or color changed, on every document that has it at once.",
      data: z.strictObject({ changes: changesOf({ name: z.string(), color: Color }) }),
      example: { changes: { name: { from: 'Paid', to: 'Settled' } } },
    }),
  ],
  'tag.deleted': [
    eventShape({
      subject: 'tag',
      meaning:
        'A tag was deleted and taken off every document that had it; those documents send no events of their own.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'field.created': [
    eventShape({
      subject: 'field',
      meaning: 'A field was created.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'field.updated': [
    eventShape({
      subject: 'field',
      meaning:
        "A field's name, its allowing several people, or its place in the order of fields changed.",
      data: z.strictObject({
        changes: changesOf({ name: z.string(), allowMultiple: z.boolean(), place: Place }),
      }),
      example: { changes: { place: { from: 3, to: 1 } } },
    }),
  ],
  'field.deleted': [
    eventShape({
      subject: 'field',
      meaning:
        'A field was deleted with its values on every document; each of its options sends its own event of being deleted, and those documents send no events of their own.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'option.created': [
    eventShape({
      subject: 'option',
      meaning: 'An option was added to a select or multi-select field.',
      data: z.strictObject({ fieldId: Id }),
      example: { fieldId: exampleFieldId },
    }),
  ],
  'option.updated': [
    eventShape({
      subject: 'option',
      meaning: "An option's name, color or place in its field's order of options changed.",
      data: z.strictObject({
        fieldId: Id,
        changes: changesOf({ name: z.string(), color: Color, place: Place }),
      }),
      example: { fieldId: exampleFieldId, changes: { color: { from: 'blue', to: 'pink' } } },
    }),
  ],
  'option.deleted': [
    eventShape({
      subject: 'option',
      meaning:
        'An option was removed from its field and taken off every document that had it; those documents send no events of their own.',
      data: z.strictObject({ fieldId: Id }),
      example: { fieldId: exampleFieldId },
    }),
  ],
} as const;
