// AI's plugin data for its runs (ADR 0123): one AI run per document, the latest time AI was asked
// to suggest for it. PaperStack keeps it in the plugin's own schema, with each row's organization
// filled in by the database. The document and the version whose text was read are named by their
// ids as the API and events give them (plain values, never keys into PaperStack's own tables).
import { organizationId } from '@octabyte-io/paperstack-plugin-sdk/data';
import { boolean, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import type { ProviderProblem } from '../provider-error.js';

/**
 * How a run stands: waiting or running; done; failed (with its reason); or skipped, as its document
 * was in the trash. A run only starts on real words, so none ends for want of them.
 */
export type RunState = 'waiting' | 'running' | 'done' | 'failed' | 'skipped';

/**
 * Why a run failed: the way its last ask of the provider failed; `hidden` when its document was
 * hidden from plugins before its job sent anything; `turnedOff` when turning AI off stopped its
 * job; or `failed` when something else went wrong on its last try (PaperStack's api, say).
 */
export type RunReason = ProviderProblem | 'hidden' | 'turnedOff' | 'failed';

/**
 * How a run started: by itself on a new upload (`upload` also for a new version or a restore), or
 * by a person pressing "Suggest".
 */
export type RunStart = 'upload' | 'asked';

/** One document's AI run. */
export const aiRuns = pgTable(
  'ai_runs',
  {
    organizationId: organizationId(),
    documentId: uuid('document_id').notNull(),
    /** The version whose file text the run reads, and its number (which never changes). */
    versionId: uuid('version_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    state: text('state').$type<RunState>().notNull(),
    /** Why it failed, as a fixed code from AI's own list; never a provider's own words. */
    reason: text('reason').$type<RunReason>(),
    /** The model the run asked, kept only when it wasn't found, so its message can name it. */
    model: text('model'),
    /** How many tries of its job have asked the provider so far. */
    tries: integer('tries').notNull().default(0),
    startedHow: text('started_how').$type<RunStart>().notNull(),
    /** The person who pressed "Suggest", by their user id; empty for a run started on upload. */
    startedBy: uuid('started_by'),
    /** Their name as they pressed it, for the card's "asked by"; empty for a run started on upload. */
    startedByName: text('started_by_name'),
    /**
     * The "Suggest with AI" list action's job run doing this run's work, by its id, so a later try
     * of the same item knows the run as its own; empty for a run of the per-document job.
     */
    listRunId: text('list_run_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the state was last set. */
    stateAt: timestamp('state_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the run ended; empty while it is waiting or running. */
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /**
     * Whether the run's version has had newer words since the run read it (ADR 0124), such as
     * OCR's plugin text handed in later: off until then.
     */
    newerWords: boolean('newer_words').notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.documentId] })],
);
