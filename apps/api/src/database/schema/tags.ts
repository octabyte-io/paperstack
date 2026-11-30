import { tagNameMaxLength } from '@paperstack/limits';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { documents } from './documents.js';
import { organizations, users } from './organizations.js';

/** Longest tag name, in characters (code points), from the shared limits. */
export { tagNameMaxLength };

// Tags the whole organization shares, and the links putting them on documents (see the ADR on a
// document's tags changing one at a time).

/** The 12 tag colors, stored by name so each theme picks its own readable shade. */
export const tagColors = [
  'red',
  'orange',
  'amber',
  'lime',
  'green',
  'teal',
  'cyan',
  'blue',
  'indigo',
  'purple',
  'pink',
  'gray',
] as const;
export type TagColor = (typeof tagColors)[number];

const quotedColors = tagColors.map((color) => `'${color}'`).join(', ');

export const tags = pgTable(
  'tags',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    /** Stored as first spelled, spaces trimmed and squeezed; unique in the organization ignoring case. */
    name: text('name').notNull(),
    color: text('color', { enum: tagColors }).notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'tags_name_length',
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(tagNameMaxLength))}`,
    ),
    check('tags_color_known', sql`${table.color} in (${sql.raw(quotedColors)})`),
    // One tag per name ignoring case; also the tag list's order (name ignoring case, then id).
    uniqueIndex('tags_organization_name_unique').on(
      table.organizationId,
      sql`lower(${table.name})`,
    ),
    // The tag list's newest-first order. Most used sorts by a count, which no index can hold.
    index('tags_organization_created').on(
      table.organizationId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
  ],
);

/** One tag on one document. Gone with the tag, or with the document once it is deleted for good. */
export const documentTags = pgTable(
  'document_tags',
  {
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ name: 'document_tags_pkey', columns: [table.documentId, table.tagId] }),
    // The documents carrying a tag: its document count, and the tag filter.
    index('document_tags_tag').on(table.tagId, table.documentId),
  ],
);
