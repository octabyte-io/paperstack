import { type FieldType, fieldTypes } from '@paperstack/search-words';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { linkMaxLength } from '@paperstack/link-rule';
import {
  fieldNameMaxLength,
  numberValueMax,
  optionNameMaxLength,
  textValueMaxLength,
} from '@paperstack/limits';
import { documents } from './documents.js';
import { tagColors } from './tags.js';
import { createdBy, id, organizationId, time } from './columns.js';
import { users } from './organizations.js';

// Fields the whole organization defines, and the values documents have for them: one value table
// per field type (see the ADR on field values living in one table per type).

// The field types shipped so far live in the search-words package, which reads field words by
// them; each later type widens that list and the check below.
export { type FieldType, fieldTypes };

// The lengths and the largest number live in the shared limits, which the plugin SDK's test
// environment copies too.
export { fieldNameMaxLength, numberValueMax, optionNameMaxLength, textValueMaxLength };

/** The field types whose value is chosen from the field's options. */
export const optionFieldTypes = ['select', 'multi_select'] as const satisfies readonly FieldType[];
export type OptionFieldType = (typeof optionFieldTypes)[number];

/** True when fields of `type` list options to choose from. */
export const hasOptions = (type: FieldType): type is OptionFieldType =>
  (optionFieldTypes as readonly FieldType[]).includes(type);

const quotedTypes = fieldTypes.map((type) => `'${type}'`).join(', ');

export const fields = pgTable(
  'fields',
  {
    id: id(),
    organizationId: organizationId(),
    /** Stored as first spelled, spaces trimmed and squeezed; unique in the organization ignoring case. */
    name: text('name').notNull(),
    type: text('type', { enum: fieldTypes }).notNull(),
    /** Where the field sits in the organization's order, lowest first. Never leaves the api. */
    position: integer('position').notNull(),
    /** Whether a user field may hold more than one user; always false on other types. */
    allowMultiple: boolean('allow_multiple').notNull().default(false),
    createdBy: createdBy(),
    createdAt: time('created_at'),
    updatedAt: time('updated_at'),
  },
  (table) => [
    check(
      'fields_name_length',
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(fieldNameMaxLength))}`,
    ),
    check('fields_type_known', sql`${table.type} in (${sql.raw(quotedTypes)})`),
    check(
      'fields_allow_multiple_user_only',
      sql`not ${table.allowMultiple} or ${table.type} = 'user'`,
    ),
    // One field per name ignoring case.
    uniqueIndex('fields_organization_name_unique').on(
      table.organizationId,
      sql`lower(${table.name})`,
    ),
    // The field list's order.
    index('fields_organization_position').on(table.organizationId, table.position),
  ],
);

const quotedColors = tagColors.map((color) => `'${color}'`).join(', ');

/**
 * The fixed, colored answers a select or multi-select field lists, in the order the organization
 * sets. Gone with their field.
 */
export const fieldOptions = pgTable(
  'field_options',
  {
    id: id(),
    fieldId: uuid('field_id')
      .notNull()
      .references(() => fields.id, { onDelete: 'cascade' }),
    /** Stored as first spelled, spaces trimmed and squeezed; unique in the field ignoring case. */
    name: text('name').notNull(),
    /** One of the 12 tag colors, by name. */
    color: text('color', { enum: tagColors }).notNull(),
    /** Where the option sits in its field's order, lowest first. Never leaves the api. */
    position: integer('position').notNull(),
    createdAt: time('created_at'),
    updatedAt: time('updated_at'),
  },
  (table) => [
    check(
      'field_options_name_length',
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(optionNameMaxLength))}`,
    ),
    check('field_options_color_known', sql`${table.color} in (${sql.raw(quotedColors)})`),
    // One option per name ignoring case in a field.
    uniqueIndex('field_options_field_name_unique').on(table.fieldId, sql`lower(${table.name})`),
    // The options' order in their field.
    index('field_options_field_position').on(table.fieldId, table.position),
  ],
);

const documentId = () =>
  uuid('document_id')
    .notNull()
    .references(() => documents.id, { onDelete: 'cascade' });
const fieldId = () =>
  uuid('field_id')
    .notNull()
    .references(() => fields.id, { onDelete: 'cascade' });

/** A text field's value on one document. Gone with the field, or with the document once deleted for good. */
export const documentTextValues = pgTable(
  'document_text_values',
  {
    documentId: documentId(),
    fieldId: fieldId(),
    value: text('value').notNull(),
  },
  (table) => [
    primaryKey({ name: 'document_text_values_pkey', columns: [table.documentId, table.fieldId] }),
    check(
      'document_text_values_length',
      sql`char_length(${table.value}) between 1 and ${sql.raw(String(textValueMaxLength))}`,
    ),
    // Filtering by a field's value, and each field's document count.
    index('document_text_values_field_value_document').on(
      table.fieldId,
      table.value,
      table.documentId,
    ),
    // Filtering by "contains" and by "is" ignoring case (`pg_trgm`; `btree_gin` for the field id).
    index('document_text_values_field_value_trigrams').using(
      'gin',
      table.fieldId,
      sql`lower(${table.value}) gin_trgm_ops`,
    ),
  ],
);

/**
 * A number field's value on one document: a `numeric` with no fixed scale, so it comes back with
 * the decimals it was saved with. Gone with the field, or with the document once deleted for good.
 */
export const documentNumberValues = pgTable(
  'document_number_values',
  {
    documentId: documentId(),
    fieldId: fieldId(),
    value: numeric('value').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'document_number_values_pkey',
      columns: [table.documentId, table.fieldId],
    }),
    check(
      'document_number_values_range',
      sql`${table.value} between ${sql.raw(`-${numberValueMax}`)} and ${sql.raw(numberValueMax)}`,
    ),
    // Filtering by a field's value, and each field's document count.
    index('document_number_values_field_value_document').on(
      table.fieldId,
      table.value,
      table.documentId,
    ),
  ],
);

/**
 * One user in a user field's value on one document (see the ADR on user field values pointing at
 * users): a value is every row for its (document, field), in `position` order, the order users were
 * added in. Gone with the field, or with the document once deleted for good; a user named here can't
 * be deleted, as with "Uploaded by".
 */
export const documentUserValues = pgTable(
  'document_user_values',
  {
    documentId: documentId(),
    fieldId: fieldId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** Where the user sits in the value, lowest first. */
    position: integer('position').notNull(),
  },
  (table) => [
    // One row per user in a value: the same user twice is refused.
    primaryKey({
      name: 'document_user_values_pkey',
      columns: [table.documentId, table.fieldId, table.userId],
    }),
    // Filtering by a field's users (the documents read from the index alone), and each field's
    // document count.
    index('document_user_values_field_user_document').on(
      table.fieldId,
      table.userId,
      table.documentId,
    ),
  ],
);

/**
 * A date field's value on one document: a plain calendar day (Postgres `date`, no time and no time
 * zone), so it is the same day for every viewer. Gone with the field, or with the document once
 * deleted for good.
 */
export const documentDateValues = pgTable(
  'document_date_values',
  {
    documentId: documentId(),
    fieldId: fieldId(),
    value: date('value', { mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({ name: 'document_date_values_pkey', columns: [table.documentId, table.fieldId] }),
    check('document_date_values_year', sql`${table.value} between '1000-01-01' and '9999-12-31'`),
    // Filtering by a field's value (the documents read from the index alone), and each field's
    // document count.
    index('document_date_values_field_value_document').on(
      table.fieldId,
      table.value,
      table.documentId,
    ),
  ],
);

/**
 * A date and time field's value on one document: one moment (`timestamptz`, stored in UTC), always
 * a whole minute, shown in each viewer's own time zone. The writer's time zone is not kept. Gone
 * with the field, or with the document once deleted for good.
 */
export const documentDateTimeValues = pgTable(
  'document_date_time_values',
  {
    documentId: documentId(),
    fieldId: fieldId(),
    value: timestamp('value', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'document_date_time_values_pkey',
      columns: [table.documentId, table.fieldId],
    }),
    check(
      'document_date_time_values_year',
      sql`${table.value} between '1000-01-01T00:00:00Z' and '9999-12-31T23:59:00Z'`,
    ),
    check(
      'document_date_time_values_whole_minute',
      sql`${table.value} = date_trunc('minute', ${table.value}, 'UTC')`,
    ),
    // Filtering by a field's value (the documents read from the index alone), and each field's
    // document count.
    index('document_date_time_values_field_value_document').on(
      table.fieldId,
      table.value,
      table.documentId,
    ),
  ],
);

/**
 * One option chosen on one document: a select field's value is its one row, a multi-select field's
 * every row for its (document, field). Each option is chosen at most once per document. Gone with the
 * option, the field, or the document once deleted for good.
 */
export const documentSelectValues = pgTable(
  'document_select_values',
  {
    documentId: documentId(),
    fieldId: fieldId(),
    optionId: uuid('option_id')
      .notNull()
      .references(() => fieldOptions.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({
      name: 'document_select_values_pkey',
      columns: [table.documentId, table.fieldId, table.optionId],
    }),
    // Each option's document count, and filtering by options (one `EXISTS` with a list of ids).
    index('document_select_values_option_document').on(table.optionId, table.documentId),
  ],
);

/**
 * A link field's value on one document: the full `http` or `https` address as the link rule saved
 * it. Gone with the field, or with the document once deleted for good.
 */
export const documentLinkValues = pgTable(
  'document_link_values',
  {
    documentId: documentId(),
    fieldId: fieldId(),
    value: text('value').notNull(),
  },
  (table) => [
    primaryKey({ name: 'document_link_values_pkey', columns: [table.documentId, table.fieldId] }),
    check(
      'document_link_values_length',
      sql`char_length(${table.value}) between 1 and ${sql.raw(String(linkMaxLength))}`,
    ),
    // Each field's document count, and `empty` and `filled`. No B-tree on the value: a long link in
    // a script of wide characters could pass the largest B-tree entry Postgres takes.
    index('document_link_values_field_document').on(table.fieldId, table.documentId),
    // Filtering by "contains" and by "is" ignoring case (`pg_trgm`; `btree_gin` for the field id).
    index('document_link_values_field_value_trigrams').using(
      'gin',
      table.fieldId,
      sql`lower(${table.value}) gin_trgm_ops`,
    ),
  ],
);

/**
 * A yes/no field's answer on one document: `true` for yes, `false` for no, a real answer that is
 * kept. Not set is no row. Gone with the field, or with the document once deleted for good.
 */
export const documentYesNoValues = pgTable(
  'document_yes_no_values',
  {
    documentId: documentId(),
    fieldId: fieldId(),
    value: boolean('value').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'document_yes_no_values_pkey',
      columns: [table.documentId, table.fieldId],
    }),
    // Filtering by a field's answer (the documents read from the index alone), and each field's
    // document count.
    index('document_yes_no_values_field_value_document').on(
      table.fieldId,
      table.value,
      table.documentId,
    ),
  ],
);
