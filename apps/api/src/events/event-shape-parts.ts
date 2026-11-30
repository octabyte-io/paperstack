import { z } from 'zod';
import type { EventSubjectKind } from './event-subject-kinds.js';

// The parts every event shape is built from (see the ADR on what an event's data holds): each
// version of an event is one strict Zod data shape with its one-sentence meaning and an example,
// and data holds ids and `changes` under the API's own field names, each change as `{ from, to }`.

/** One version of an event: what it is about, what it means, its data shape and an example of it. */
export interface EventShape<Data extends z.ZodType = z.ZodType> {
  /** The kind of thing its subject is. */
  subject: EventSubjectKind;
  /** One hand-written sentence on when it is sent and what it says, for the catalogue. */
  meaning: string;
  /** Its data, strict: the recorder refuses any field not named here. */
  data: Data;
  /** Data such an event could carry; it must pass `data`. */
  example: z.input<Data>;
  /**
   * The newer version sent next to this one (see the ADR on every sent event version being kept
   * until 2.0). A replaced version is still sent; left out, an older version is no longer sent, as
   * on 0.x.
   */
  replacedBy?: number;
  /**
   * A replaced version's builder: its data, made from the change the recorder sends (the data of
   * the newest version, as checked against that version's shape). The recorder saves it in the
   * same event, under the same id; a replaced version needs one.
   */
  build?: (newest: never) => z.input<Data>;
  /** Experimental (see the ADR on experimental parts): it may change or go in a minor release. */
  experimental?: true;
  /** Deprecated in release `since` (such as `1.3`): still sent, but listen to version `use`. */
  deprecated?: { use: number; since: string };
}

/** One version of an event, typed so its example must fit its data shape. */
export const eventShape = <Data extends z.ZodType>(shape: EventShape<Data>): EventShape<Data> =>
  shape;

/** A value before and after a change, as `{ from, to }`. */
export const change = <Value extends z.ZodType>(value: Value) =>
  z.strictObject({ from: value, to: value });

/**
 * An event's `changes`: for each of these API field names, a `{ from, to }` change of its value,
 * left out when that field didn't change; at least one is named.
 */
export const changesOf = <Fields extends Record<string, z.ZodType>>(fields: Fields) =>
  z
    .strictObject(
      Object.fromEntries(
        Object.entries(fields).map(([name, value]) => [name, change(value).optional()]),
      ) as { [Name in keyof Fields]: z.ZodOptional<ReturnType<typeof change<Fields[Name]>>> },
    )
    .refine((changes) => Object.keys(changes).length > 0, 'Name at least one change.');

export const Id = z.uuid();

/** A folder's id, `null` for the top. */
export const FolderId = Id.nullable();

// Ids the shapes' examples share, so every example names the same thing by the same id.
export const exampleUserId = '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90';
export const exampleVersionId = '0193a6f2-6c1e-7d4b-9a1f-3c5e8b2d4f60';
export const exampleFolderId = '0193a6f2-5b0d-7c3a-8e9f-2b4d7a1c3e50';
export const exampleTagId = '0193a6f2-7d2f-7e5c-ab20-4d6f9c3e5a70';
export const exampleFieldId = '0193a6f2-8e30-7f6d-bc31-5e7a0d4f6b80';
