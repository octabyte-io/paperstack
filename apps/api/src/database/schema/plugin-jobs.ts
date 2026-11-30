import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, time } from './columns.js';
import { installedPlugins } from './installed-plugins.js';
import { users } from './organizations.js';

// Plugin job runs and their job items (ADR 0075): core tables, never in a plugin's own schema.
// PostgreSQL holds each run and its list of items; the plugin's queue only carries the work (ADR
// 0080). Runs belong to the plugin's install row, so uninstalling deletes them.

const quoted = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * Where a run stands: `waiting` and `running` are live; `finished` (every item done), `finished_with_failures` (any item
 * failed, even all), `failed` (no item ran) and `stopped` are final.
 */
export const jobRunStates = [
  'waiting',
  'running',
  'finished',
  'finished_with_failures',
  'failed',
  'stopped',
] as const;

/** The states of a run still to work on. */
export const liveJobRunStates = [
  'waiting',
  'running',
] as const satisfies readonly (typeof jobRunStates)[number][];

/**
 * How a run started: a plugin command clicked (with its key), an event handler, the plugin's
 * turn-on step, "Try the failed ones again", or a plugin list action on the selected documents.
 */
export const jobRunStarts = ['command', 'event', 'turn_on', 'retry', 'list_action'] as const;

/**
 * Why a run was stopped: a person clicked Stop, the plugin was turned off, or the plugin's new
 * version no longer lists its job.
 */
export const jobRunStops = ['person', 'plugin_off', 'job_not_in_version'] as const;

/** Where one job item stands. */
const jobItemStates = ['waiting', 'running', 'done', 'failed'] as const;

export const pluginJobRuns = pgTable(
  'plugin_job_runs',
  {
    id: id(),
    organizationId: organizationId(),
    installedPluginId: uuid('installed_plugin_id')
      .notNull()
      .references(() => installedPlugins.id, { onDelete: 'cascade' }),
    /** The plugin's fixed name. */
    pluginName: text('plugin_name').notNull(),
    /** The key of the job, one of the manifest's `jobs`. */
    job: text('job').notNull(),
    /** The job's input, plain JSON (null when none). */
    input: jsonb('input').notNull(),
    /** While the run is live, a start with the same key answers it instead of making a new one. */
    dedupeKey: text('dedupe_key'),
    startedHow: text('started_how', { enum: jobRunStarts }).notNull(),
    /** The command's key, when a command started it. */
    command: text('command'),
    /** The person who clicked, when a person started it. */
    startedBy: uuid('started_by').references(() => users.id, { onDelete: 'restrict' }),
    /**
     * The run whose failed items this run tries again, when "Try the failed ones again" started it;
     * emptied once that run is cleaned up.
     */
    retryOf: uuid('retry_of').references((): AnyPgColumn => pluginJobRuns.id, {
      onDelete: 'set null',
    }),
    state: text('state', { enum: jobRunStates }).notNull().default('waiting'),
    itemCount: integer('item_count').notNull().default(0),
    /**
     * How many of its items its item steps added (`ctx.items.add`), counted in `itemCount` too: the
     * rest are the items it started with, such as a list action's documents.
     */
    addedCount: integer('added_count').notNull().default(0),
    doneCount: integer('done_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    /**
     * The id of the request that started the run (ADR 0130), so its items and its plugin's own api
     * calls log under it; empty for a run no request started.
     */
    requestId: text('request_id'),
    /** Why a failed run failed. */
    problem: text('problem'),
    /** Why a stopped run was stopped; empty for any other. */
    stoppedWhy: text('stopped_why', { enum: jobRunStops }),
    /** The person who clicked Stop, when a person stopped it. */
    stoppedBy: uuid('stopped_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: time('created_at'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (table) => [
    // Only one live run per key: two quick clicks of one command never make two runs.
    uniqueIndex('plugin_job_runs_live_key_unique')
      .on(table.installedPluginId, table.dedupeKey)
      .where(
        sql`${table.state} in (${quoted(liveJobRunStates)}) and ${table.dedupeKey} is not null`,
      ),
    index('plugin_job_runs_installed_plugin').on(table.installedPluginId, table.createdAt),
    check('plugin_job_runs_state_known', sql`${table.state} in (${quoted(jobRunStates)})`),
    check(
      'plugin_job_runs_started_how_known',
      sql`${table.startedHow} in (${quoted(jobRunStarts)})`,
    ),
    check(
      'plugin_job_runs_command_whole',
      sql`(${table.startedHow} = 'command') = (${table.command} is not null)`,
    ),
    check(
      'plugin_job_runs_retry_of_retry',
      sql`${table.retryOf} is null or ${table.startedHow} = 'retry'`,
    ),
    check(
      'plugin_job_runs_stopped_whole',
      sql`(${table.state} = 'stopped') = (${table.stoppedWhy} is not null) and (${table.stoppedWhy} in (${quoted(jobRunStops)}) or ${table.stoppedWhy} is null) and coalesce(${table.stoppedWhy} = 'person', false) = (${table.stoppedBy} is not null)`,
    ),
    check(
      'plugin_job_runs_counts',
      sql`${table.doneCount} >= 0 and ${table.failedCount} >= 0 and ${table.doneCount} + ${table.failedCount} <= ${table.itemCount} and ${table.addedCount} between 0 and ${table.itemCount}`,
    ),
  ],
);

/**
 * The items of a run, in the order they run. A done item is kept only while its run is live:
 * once it ends, successful items are only its count; failed ones keep their error, cut to 500
 * characters.
 */
export const pluginJobItems = pgTable(
  'plugin_job_items',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => pluginJobRuns.id, { onDelete: 'cascade' }),
    /** The item's id, as the job's listing step gave it (the job's key when it has none). */
    item: text('item').notNull(),
    /**
     * For an item an item step added (`ctx.items.add`), the item the run started with that it
     * stems from (such as the document whose page it is); empty for an item the run started with.
     */
    rootItem: text('root_item'),
    position: integer('position').notNull(),
    state: text('state', { enum: jobItemStates }).notNull().default('waiting'),
    error: text('error'),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.item] }),
    check('plugin_job_items_state_known', sql`${table.state} in (${quoted(jobItemStates)})`),
    check('plugin_job_items_error_short', sql`char_length(${table.error}) <= 500`),
  ],
);
