// OCR's plugin data: the OCR status of each version it was asked to read (ADR 0115), one row per
// version. PaperStack keeps it in the plugin's own schema, with each row's organization filled in
// by the database. Only OCR's own code writes it: the handler that starts a read writes `waiting`,
// the read's job item `reading` and then how it ended. A version with no row is "Not read yet".
import { organizationId } from '@octabyte-io/paperstack-plugin-sdk/data';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import type { FailedReason, NoteNumbers, RowStatus, SkippedReason } from '../status-codes.js';

/**
 * One version's OCR status. The version and its document are named by their ids as the API and
 * events give them (plain values, never keys into PaperStack's own tables), and by the version's
 * number, which never changes and which the API addresses it by.
 */
export const ocrStatuses = pgTable(
  'ocr_statuses',
  {
    organizationId: organizationId(),
    versionId: uuid('version_id').notNull(),
    documentId: uuid('document_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    status: text('status').$type<RowStatus>().notNull(),
    /** Why it failed or was skipped, as a fixed code such as `file_unreadable`; always set for those. */
    reason: text('reason').$type<FailedReason | SkippedReason>(),
    /** A note on a finished read, as a fixed code, and the numbers its sentence names. */
    note: text('note'),
    noteNumbers: jsonb('note_numbers').$type<NoteNumbers>(),
    /** The languages read in, as Tesseract's own codes such as `eng` in option order, set as a read starts. */
    languages: text('languages').array().notNull().default([]),
    /**
     * For a read failed as `language_missing`: the ticked languages with no file, as Tesseract's
     * codes in option order; empty otherwise.
     */
    missingLanguages: text('missing_languages').array().notNull().default([]),
    pages: integer('pages'),
    /** How many pages the file has, and how many of them already had typed text, once listed. */
    pagesInFile: integer('pages_in_file'),
    pagesWithText: integer('pages_with_text'),
    /** How many tries of each page's read have started, by page ("1"), as its job item counts them. */
    pageTries: jsonb('page_tries').$type<Record<string, number>>().notNull().default({}),
    /** How each page the run reads ended, by page: `done`, or the reason it failed. */
    pageEnds: jsonb('page_ends')
      .$type<Record<string, 'done' | FailedReason>>()
      .notNull()
      .default({}),
    /** When the status was last set. */
    statusAt: timestamp('status_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the read finished; empty until it has. */
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** Whether a person asked for the read, rather than OCR starting it by itself. */
    asked: boolean('asked').notNull().default(false),
    /** When OCR last handed in text for the version; empty when it never did, or it was cleared. */
    textSavedAt: timestamp('text_saved_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.versionId] }),
    index('ocr_statuses_document_idx').on(table.organizationId, table.documentId),
  ],
);
