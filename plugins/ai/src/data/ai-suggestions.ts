// AI's plugin data for its suggestions (ADR 0123): one AI suggestion per suggested value (a title,
// a description, a tag: one of the organization's tags by its id, or a new tag by its name, or a
// field value: for one of the organization's fields, by its id),
// which belongs to the document, not the version, and names the version whose run made it. A later
// run never wipes an accepted or rejected row, and a failed run makes none. PaperStack keeps it in
// the plugin's own schema, with each row's organization filled in by the database.
import { organizationId } from '@octabyte-io/paperstack-plugin-sdk/data';
import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * What a suggestion is for: the title, the description, a tag or a field's value (later kinds are
 * only ever added).
 */
export type SuggestionKind = 'title' | 'description' | 'tag' | 'field';

/**
 * Where a suggestion stands: waiting for a person, or decided; or `filled`, an Automatic fill: AI
 * wrote the value itself, through its own token; later `undone`, once a person took it back.
 */
export type SuggestionState = 'suggested' | 'accepted' | 'rejected' | 'filled' | 'undone';

/** One suggested value for a document. */
export const aiSuggestions = pgTable(
  'ai_suggestions',
  {
    organizationId: organizationId(),
    id: uuid('id').notNull().defaultRandom(),
    documentId: uuid('document_id').notNull(),
    /**
     * The version whose run made it, by its id and its number. Every row AI writes names its
     * version's id; a row from before AI kept it took its run's, and stays empty only if it had
     * no run of that version.
     */
    versionId: uuid('version_id'),
    versionNumber: integer('version_number').notNull(),
    kind: text('kind').$type<SuggestionKind>().notNull(),
    /**
     * The suggested value; once accepted, the text actually written to the document. For a tag,
     * its name as matched: a new tag's cleaned name as the AI spelled it, or the existing tag's
     * name then (the section shows its current one). For a field value, the value in the api's
     * own form.
     */
    value: text('value').notNull(),
    /** For a field value, the field's id; empty for other kinds. */
    fieldId: uuid('field_id'),
    /** For a tag that is one of the organization's tags, its id; empty for a new tag and other kinds. */
    tagId: uuid('tag_id'),
    /** For a new tag once accepted, the id of the tag added to the document; empty until then. */
    addedTagId: uuid('added_tag_id'),
    /** For a tag, its place in the AI's answer, the first being 0: the section keeps that order. */
    position: integer('position'),
    state: text('state').$type<SuggestionState>().notNull().default('suggested'),
    /**
     * For an Automatic fill, the document's value it replaced (for "Was:", and for an Undo of a
     * title), and when AI wrote it, as PaperStack dated the change; empty for other states.
     */
    previousValue: text('previous_value'),
    filledAt: timestamp('filled_at', { withTimezone: true }),
    /**
     * Who accepted or rejected it (or undid an Automatic fill), by user id; empty while waiting,
     * or when counted as used.
     */
    decidedBy: uuid('decided_by'),
    /** Their name as it was then, for "Rejected by Ali"; empty when no one decided. */
    decidedByName: text('decided_by_name'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Whether the person changed the value before accepting it. */
    edited: boolean('edited').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    index('ai_suggestions_document_idx').on(table.organizationId, table.documentId),
  ],
);
