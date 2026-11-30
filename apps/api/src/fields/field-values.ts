import type { TextValueType } from '@paperstack/document-rules';
import { type SQLWrapper, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  documentDateTimeValues,
  documentDateValues,
  documentLinkValues,
  documentNumberValues,
  documents,
  documentSelectValues,
  documentTextValues,
  documentUserValues,
  documentYesNoValues,
  fieldOptions,
  fields,
  users,
} from '../database/schema/index.js';
import { inUse } from '../documents/document-in-use.js';
import { UserRef, userRefOf } from '../documents/user-ref.js';
import type { Sight } from '../sight/sight.js';

// A document's values, one value table per field type (see the ADR on field values living in one
// table per type). Each new type adds its table and its shape here, and its rules to the shared
// document rules.

/**
 * A value as text: what a text field holds, a number field's exact decimal as plain text, a date
 * field's day as `YYYY-MM-DD`, a date and time field's moment in UTC such as
 * `2026-03-12T09:30:00.000Z`, or a link field's full address.
 */
const TextValue = z
  .object({
    fieldId: z.uuid(),
    /**
     * The text as saved; for a number field, plain decimal text such as `1234.50`; for a select
     * field, the chosen option's id (its name and color are in the field list); for a date field,
     * the day such as `2026-03-12`; for a date and time field, the moment in UTC to the minute such
     * as `2026-03-12T09:30:00.000Z`; for a link field, the full address such as
     * `https://acme.com/docs`.
     */
    value: z.string(),
  })
  .meta({ id: 'TextValue' });

/** A user field's value: always a list of users, even for a one-user field, in stored order. */
const UserValue = z
  .object({
    fieldId: z.uuid(),
    /** The users in the order they were added; each says whether they are deactivated. */
    value: z.array(UserRef),
  })
  .meta({ id: 'UserValue' });

/** A multi-select field's value: the ids of the options chosen, in the field's option order. */
const OptionsValue = z
  .object({
    fieldId: z.uuid(),
    /**
     * The chosen options' ids in the order the organization sets for the field's options (never
     * the order they were added); their names and colors are in the field list.
     */
    value: z.array(z.uuid()),
  })
  .meta({ id: 'OptionsValue' });
/** A yes/no field's answer: `true` for yes, `false` for no. Not set is no value at all. */
const YesNoValue = z
  .object({
    fieldId: z.uuid(),
    value: z.boolean(),
  })
  .meta({ id: 'YesNoValue' });

/**
 * One filled-in field on a document. Declared per type, so a type whose value is not text adds its
 * own shape here.
 */
export const FieldValue = z
  .union([TextValue, UserValue, YesNoValue, OptionsValue])
  .meta({ id: 'FieldValue' });

export type FieldValue = z.infer<typeof FieldValue>;

/**
 * Every value of every type as `(document_id, field_id, value)`, the value as text. Filter it
 * outside: Postgres pushes the filter into each table.
 */
export const everyValue = sql`(
  select ${documentTextValues.documentId} as document_id, ${documentTextValues.fieldId} as field_id,
         ${documentTextValues.value} as value
  from ${documentTextValues}
  union all
  select ${documentNumberValues.documentId}, ${documentNumberValues.fieldId},
         ${documentNumberValues.value}::text
  from ${documentNumberValues}
  union all
  select ${documentLinkValues.documentId}, ${documentLinkValues.fieldId}, ${documentLinkValues.value}
  from ${documentLinkValues}
  union all
  select ${documentDateValues.documentId}, ${documentDateValues.fieldId},
         to_char(${documentDateValues.value}, 'YYYY-MM-DD')
  from ${documentDateValues}
  union all
  select ${documentDateTimeValues.documentId}, ${documentDateTimeValues.fieldId},
         to_char(${documentDateTimeValues.value} at time zone 'UTC',
                 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from ${documentDateTimeValues}
)`;

/**
 * Every filled-in field as `(document_id, field_id)`, once per document whatever its type: a user
 * field's value is many rows, one per user, and a multi-select field's one per option. Filter it
 * outside, as {@link everyValue}.
 */
export const everyFilledField = sql`(
  select valued.document_id, valued.field_id from ${everyValue} as valued
  union all
  select distinct ${documentUserValues.documentId}, ${documentUserValues.fieldId}
  from ${documentUserValues}
  union all
  select distinct ${documentSelectValues.documentId}, ${documentSelectValues.fieldId}
  from ${documentSelectValues}
  union all
  select ${documentYesNoValues.documentId}, ${documentYesNoValues.fieldId}
  from ${documentYesNoValues}
)`;

/** The person a user value row names, as a `UserRef`. */
const valueUser = userRefOf(users);

/**
 * A (document, field)'s chosen options as JSON, in the field's option order: a multi-select
 * field's as a list of ids, a select field's one id as text. Grouped by document, field and the
 * field's type, as `option_field`.
 */
const chosenOptionIds = sql`case when option_field.type = 'multi_select'
  then json_agg(${documentSelectValues.optionId} order by ${fieldOptions.position}, ${fieldOptions.id})
  else json_agg(${documentSelectValues.optionId}) -> 0 end`;

/**
 * Every value of every type as `(document_id, field_id, value)`, the value as JSON: text as a
 * string, a user field's users as a list of `UserRef` in stored order, a yes/no answer as `true` or
 * `false`, a select field's option id as a string and a multi-select field's as a list. Filter it
 * outside.
 */
const everyValueAsJson = sql`(
  select valued.document_id, valued.field_id, to_json(valued.value) as value
  from ${everyValue} as valued
  union all
  select ${documentUserValues.documentId}, ${documentUserValues.fieldId},
         json_agg(json_build_object('id', ${valueUser.id}, 'name', ${valueUser.name},
                                    'deactivated', ${valueUser.deactivated})
                  order by ${documentUserValues.position})
  from ${documentUserValues} join ${users} on ${users.id} = ${documentUserValues.userId}
  group by ${documentUserValues.documentId}, ${documentUserValues.fieldId}
  union all
  select ${documentSelectValues.documentId}, ${documentSelectValues.fieldId},
         ${chosenOptionIds}
  from ${documentSelectValues}
  join ${fieldOptions} on ${fieldOptions.id} = ${documentSelectValues.optionId}
  join ${fields} as option_field on option_field.id = ${documentSelectValues.fieldId}
  group by ${documentSelectValues.documentId}, ${documentSelectValues.fieldId}, option_field.type
  union all
  select ${documentYesNoValues.documentId}, ${documentYesNoValues.fieldId},
         to_json(${documentYesNoValues.value})
  from ${documentYesNoValues}
)`;

/** A document's values as a JSON array of `{ fieldId, value }`, in the organization's field order. */
export const valuesOfDocument = sql<FieldValue[]>`coalesce(
  (select json_agg(json_build_object('fieldId', valued.field_id, 'value', valued.value)
                   order by ${fields.position}, ${fields.id})
   from ${everyValueAsJson} as valued join ${fields} on ${fields.id} = valued.field_id
   where valued.document_id = ${documents.id}),
  '[]'::json)`;

/** Where each type's values are stored. */
export const valueTables = {
  text: documentTextValues,
  number: documentNumberValues,
  date: documentDateValues,
  date_time: documentDateTimeValues,
  link: documentLinkValues,
} satisfies Record<TextValueType, unknown>;

/**
 * How many documents in use (not in the trash) that `sight` sees have the option `optionId` names
 * chosen. Name the option in full (`"field_options"."id"`): in a query on one table alone its id
 * comes out unqualified, and would name the document's id here.
 */
export const optionDocumentCount = (optionId: SQLWrapper, sight: Sight) => sql<number>`(
  select count(*)::int
  from ${documentSelectValues} as chosen
  join ${documents} on ${documents.id} = chosen.document_id and ${inUse(sight)}
  where chosen.option_id = ${optionId}
)`;
