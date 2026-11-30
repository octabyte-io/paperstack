import { z } from 'zod';
import { jobRunStarts, jobRunStates, jobRunStops } from '../database/schema/index.js';
import { TimeZone } from '../api-pattern/time-zone.js';
import { UserRef } from '../documents/user-ref.js';
import { PluginKey, PluginParams } from './plugins.schemas.js';

/** The path of one of a plugin's commands: the plugin's fixed name and the command's key. */
export const PluginCommandParams = PluginParams.extend({
  command: PluginKey,
});
export type PluginCommandParams = z.infer<typeof PluginCommandParams>;

/** The path of one of a plugin's job runs: the plugin's fixed name and the run's id. */
export const PluginJobRunParams = PluginParams.extend({
  // No format check on purpose: a malformed id answers 404 like an unknown one (not 400), so run
  // ids can't be probed. The service checks the format.
  run: z.string(),
});
export type PluginJobRunParams = z.infer<typeof PluginJobRunParams>;

/** One job run of a plugin in the caller's organization (ADR 0075). */
export const PluginJobRun = z
  .object({
    id: z.uuid(),
    /** The job's key. */
    job: z.string(),
    /** What the plugin's page calls the job: its manifest's label, else its key. */
    jobLabel: z.string(),
    /**
     * `waiting` and `running` while live; then `finished` (every item done),
     * `finished_with_failures` (any item failed), `failed` (no item ran, see `problem`) or `stopped`.
     */
    state: z.enum(jobRunStates).meta({ id: 'PluginJobRunState' }),
    /** How it started: a plugin command, an event handler, turning the plugin on, or a retry. */
    startedHow: z.enum(jobRunStarts).meta({ id: 'PluginJobRunStart' }),
    /** The key of the command that started it; empty when no command did. */
    command: z.string().nullable(),
    /**
     * The run whose failed items a retry tries again; empty for any other run, and once that run
     * is cleaned up.
     */
    retryOf: z.uuid().nullable(),
    /** The person who started it; empty when the plugin did. */
    startedBy: UserRef.nullable(),
    /** How many items it has, and how many of them are done and failed. */
    itemCount: z.number().int(),
    doneCount: z.number().int(),
    failedCount: z.number().int(),
    /** Why a failed run failed, one sentence; empty otherwise. */
    problem: z.string().nullable(),
    /**
     * Why a stopped run was stopped: a person clicked Stop (see `stoppedBy`), the plugin was turned
     * off, or its new version no longer lists the job; empty for any other run.
     */
    stoppedWhy: z.enum(jobRunStops).nullable().meta({ id: 'PluginJobRunStop' }),
    /** The person who clicked Stop; empty when no person stopped it. */
    stoppedBy: UserRef.nullable(),
    createdAt: z.iso.datetime(),
    /** When its first item started, and when it ended; empty until then. */
    startedAt: z.iso.datetime().nullable(),
    endedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'PluginJobRun' });

export type PluginJobRun = z.infer<typeof PluginJobRun>;

/** One failed item of a job run: its id and why it failed (cut to 500 characters). */
export const FailedItem = z
  .object({
    /** The item's id, as the job's listing step gave it (the job's key when it has none). */
    item: z.string(),
    error: z.string().nullable(),
  })
  .meta({ id: 'PluginJobFailedItem' });

export type FailedItem = z.infer<typeof FailedItem>;

/** One job run of a plugin for its details panel, with its first failed items. */
export const PluginJobRunDetails = PluginJobRun.extend({
  /** Its first 100 failed items, in the order they ran; `failedCount` says how many in all. */
  failedItems: z.array(FailedItem),
}).meta({ id: 'PluginJobRunDetails' });

export type PluginJobRunDetails = z.infer<typeof PluginJobRunDetails>;

/** How the plugin's page lists its runs: event-started ones grouped by the day, judged in `tz`. */
export const PluginJobRunsQuery = z.strictObject({ tz: TimeZone.default('UTC') });
export type PluginJobRunsQuery = z.infer<typeof PluginJobRunsQuery>;

/**
 * One job's runs started by the plugin's event handlers that ended on one day, as the plugin's
 * page shows them on one line ("Tag new documents: 38 today, all fine") that opens into its runs.
 */
export const PluginEventRunDay = z
  .object({
    job: z.string(),
    jobLabel: z.string(),
    /** The day they ended, judged in the time zone asked for. */
    day: z.iso.date(),
    /** How many ended that day, and how many of them in each final state. */
    runCount: z.number().int(),
    finishedCount: z.number().int(),
    finishedWithFailuresCount: z.number().int(),
    failedCount: z.number().int(),
    stoppedCount: z.number().int(),
    /** When the latest of them ended. */
    lastEndedAt: z.iso.datetime(),
    /** Its latest runs (at most 25), the latest first. */
    runs: z.array(PluginJobRun),
  })
  .meta({ id: 'PluginEventRunDay' });

export type PluginEventRunDay = z.infer<typeof PluginEventRunDay>;

/** A plugin's job runs in the caller's organization, as its page shows them. */
export const PluginJobRuns = z
  .object({
    /** Each of the plugin's commands' latest run, in the order its page shows the commands. */
    commandRuns: z.array(PluginJobRun),
    /** Its waiting and running runs, oldest first. */
    liveRuns: z.array(PluginJobRun),
    /**
     * Its latest runs that ended and that no event handler started (at most 100), the latest
     * first.
     */
    pastRuns: z.array(PluginJobRun),
    /**
     * The runs its event handlers started that ended, grouped per job per day (the latest 20
     * groups), the latest first.
     */
    eventRunDays: z.array(PluginEventRunDay),
  })
  .meta({ id: 'PluginJobRuns' });

export type PluginJobRuns = z.infer<typeof PluginJobRuns>;
