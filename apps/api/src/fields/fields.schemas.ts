import { z } from 'zod';
import { atMost, squeezed } from '../api-pattern/text-length.js';
import {
  fieldNameMaxLength,
  fieldTypes,
  optionNameMaxLength,
  tagColors,
} from '../database/schema/index.js';

/** What every field has, whatever its type. */
const fieldBase = {
  id: z.uuid(),
  name: z.string(),
  /** Documents with a value for the field, leaving out those in the trash. */
  documentCount: z.number().int().nonnegative(),
};

/** A text field: one line of up to 255 characters per document. No settings of its own. */
const TextField = z.object({ ...fieldBase, type: z.literal('text') }).meta({ id: 'TextField' });

/** A number field: an exact decimal per document. No settings of its own. */
const NumberField = z
  .object({ ...fieldBase, type: z.literal('number') })
  .meta({ id: 'NumberField' });

/** A link field: one `http` or `https` address per document, opened in a new tab. No settings of its own. */
const LinkField = z.object({ ...fieldBase, type: z.literal('link') }).meta({ id: 'LinkField' });

/** One of the 12 tag colors, by name, as options use them. */
const OptionColor = z.enum(tagColors);

/** One of the fixed, colored answers a select or multi-select field lists. */
export const FieldOption = z
  .object({
    id: z.uuid(),
    name: z.string(),
    color: OptionColor,
    /** Documents in use that have the option chosen, leaving out those in the trash. */
    documentCount: z.number().int().nonnegative(),
  })
  .meta({ id: 'FieldOption' });

export type FieldOption = z.infer<typeof FieldOption>;

/** A select or multi-select field's options, in the order the organization sets. */
const FieldOptionList = z.array(FieldOption).meta({ id: 'FieldOptionList' });

/** A select field: one of its options per document. */
const SelectField = z
  .object({ ...fieldBase, type: z.literal('select'), options: FieldOptionList })
  .meta({ id: 'SelectField' });

/** A multi-select field: one or more of its options per document, each at most once. */
const MultiSelectField = z
  .object({ ...fieldBase, type: z.literal('multi_select'), options: FieldOptionList })
  .meta({ id: 'MultiSelectField' });

/** A date field: a plain calendar day per document. No settings of its own. */
const DateField = z.object({ ...fieldBase, type: z.literal('date') }).meta({ id: 'DateField' });

/** A date and time field: one moment to the minute per document. No settings of its own. */
const DateTimeField = z
  .object({ ...fieldBase, type: z.literal('date_time') })
  .meta({ id: 'DateTimeField' });
/** A yes/no field: yes, no or not set per document. No settings of its own, no default. */
const YesNoField = z.object({ ...fieldBase, type: z.literal('yes_no') }).meta({ id: 'YesNoField' });

/**
 * A user field: teammates per document, always read as a list. `allowMultiple` says whether it may
 * hold more than one user ("Allow more than one person") or only one.
 */
const UserField = z
  .object({ ...fieldBase, type: z.literal('user'), allowMultiple: z.boolean() })
  .meta({ id: 'UserField' });

/**
 * A field the whole organization shares: a named blank everyone fills in on documents. Declared
 * per type, so a type with settings of its own carries them next to the shared ones.
 */
export const Field = z
  .discriminatedUnion('type', [
    TextField,
    NumberField,
    UserField,
    SelectField,
    MultiSelectField,
    DateField,
    DateTimeField,
    LinkField,
    YesNoField,
  ])
  .meta({ id: 'Field' });

export type Field = z.infer<typeof Field>;

/**
 * Every field of the organization at once, in the organization's order. `nextCursor` is always
 * `null` for now, but follow it if it isn't: paging may come.
 */
export const FieldList = z
  .object({
    items: z.array(Field),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'FieldList' });

export type FieldList = z.infer<typeof FieldList>;

/** A field name: spaces trimmed and every run inside squeezed to one, then 1 to 50 characters. */
const FieldName = squeezed
  .pipe(z.string().min(1, "Field name can't be empty."))
  .pipe(atMost(fieldNameMaxLength));

/** One of the field types shipped so far. */
const FieldTypeInput = z.enum(fieldTypes, {
  error: (issue) =>
    issue.input === undefined ? 'Required.' : `Must be one of: ${fieldTypes.join(', ')}.`,
});

/** The message for `allowMultiple` sent for a field that is not a user field. */
export const allowMultipleUserOnly = 'Only user fields take this setting.';

/**
 * A new field: its name and its type, fixed once made. A user field may say `allowMultiple` (false
 * when left out); no other type takes it.
 */
export const CreateFieldInput = z
  .strictObject({
    name: FieldName,
    type: FieldTypeInput,
    allowMultiple: z.boolean().optional(),
  })
  .superRefine((input, context) => {
    if (input.allowMultiple !== undefined && input.type !== 'user') {
      context.addIssue({ code: 'custom', path: ['allowMultiple'], message: allowMultipleUserOnly });
    }
  });

export type CreateFieldInput = z.infer<typeof CreateFieldInput>;

/**
 * A change to a field: only what changes. `name` renames it; `before` moves it to sit directly
 * above the field with that id, or to the end when `null`; `allowMultiple`, on a user field only,
 * lets it hold more than one user or only one. Its type can't change.
 */
export const UpdateFieldInput = z.strictObject({
  name: FieldName.optional(),
  allowMultiple: z.boolean().optional(),
  // A plain string, not a uuid: a malformed id answers 404 like an unknown one, so ids can't be
  // probed. The service checks the format.
  before: z.string().nullable().optional(),
});

export type UpdateFieldInput = z.infer<typeof UpdateFieldInput>;

/** An option name: spaces trimmed and squeezed, then 1 to 50 characters. */
const OptionName = squeezed
  .pipe(z.string().min(1, "Option name can't be empty."))
  .pipe(atMost(optionNameMaxLength));

/** A new option: its name, and its color (a random one of the 12 when left out). */
export const CreateOptionInput = z.strictObject({
  name: OptionName,
  color: OptionColor.optional(),
});

export type CreateOptionInput = z.infer<typeof CreateOptionInput>;

/**
 * A change to an option: only what changes. `name` renames it, `color` recolors it, and `before`
 * moves it to sit directly above the field's option with that id, or to the bottom when `null`.
 */
export const UpdateOptionInput = z.strictObject({
  name: OptionName.optional(),
  color: OptionColor.optional(),
  // A plain string, not a uuid: a malformed id answers 404 like an unknown one, so ids can't be
  // probed. The service checks the format.
  before: z.string().nullable().optional(),
});

export type UpdateOptionInput = z.infer<typeof UpdateOptionInput>;
