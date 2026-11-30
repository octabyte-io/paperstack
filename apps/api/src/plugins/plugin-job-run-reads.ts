import { HttpStatus } from '@nestjs/common';
import { eq, type SQL, sql } from 'drizzle-orm';
import { alias, type PgColumn } from 'drizzle-orm/pg-core';
import { ProblemException } from '../api-pattern/problem.js';
import type { Database } from '../database/database.js';
import { memberships, pluginJobRuns, users } from '../database/schema/index.js';
import type { PluginJobRun } from './plugin-jobs.schemas.js';

// Reading plugin job runs as the api answers them (ADR 0075): with their jobs labelled and the
// people who started and stopped them.

const stopper = alias(users, 'stopper');

/** The columns that select `person` as a `UserRef`, deactivated as they are in the run's organization. */
const personOf = <Id extends PgColumn, Name extends PgColumn>(person: { id: Id; name: Name }) => ({
  id: person.id,
  name: person.name,
  deactivated: sql<boolean>`exists (
    select 1 from ${memberships}
    where ${memberships.userId} = ${person.id}
      and ${memberships.organizationId} = ${pluginJobRuns.organizationId}
      and ${memberships.deactivatedAt} is not null)`,
});

/** A run's columns, with the people who started and stopped it. */
const runColumns = {
  id: pluginJobRuns.id,
  job: pluginJobRuns.job,
  state: pluginJobRuns.state,
  startedHow: pluginJobRuns.startedHow,
  command: pluginJobRuns.command,
  retryOf: pluginJobRuns.retryOf,
  startedBy: personOf(users),
  startedById: pluginJobRuns.startedBy,
  itemCount: pluginJobRuns.itemCount,
  doneCount: pluginJobRuns.doneCount,
  failedCount: pluginJobRuns.failedCount,
  problem: pluginJobRuns.problem,
  stoppedWhy: pluginJobRuns.stoppedWhy,
  stoppedBy: personOf(stopper),
  stoppedById: pluginJobRuns.stoppedBy,
  createdAt: pluginJobRuns.createdAt,
  startedAt: pluginJobRuns.startedAt,
  endedAt: pluginJobRuns.endedAt,
};

/** A job as a manifest lists it. */
export type Job = { key: string; label: string };

/** What the plugin's page calls job `key`: its label in `jobs`, else its key. */
export const labelOf = (jobs: readonly Job[], key: string) =>
  jobs.find((job) => job.key === key)?.label ?? key;

/**
 * The runs `where` picks in `order` (at most `limit`), as the api answers them, their jobs
 * labelled from `jobs`.
 */
export async function readRuns(
  database: Database,
  jobs: readonly Job[],
  where: SQL,
  { order = [], limit }: { order?: SQL[]; limit?: number } = {},
): Promise<PluginJobRun[]> {
  const picked = database.db
    .select(runColumns)
    .from(pluginJobRuns)
    .leftJoin(users, eq(users.id, pluginJobRuns.startedBy))
    .leftJoin(stopper, eq(stopper.id, pluginJobRuns.stoppedBy))
    .where(where)
    .orderBy(...order)
    .$dynamic();
  const rows = await (limit === undefined ? picked : picked.limit(limit));
  return rows.map(({ startedById, startedBy, stoppedById, stoppedBy, ...row }) => ({
    ...row,
    jobLabel: labelOf(jobs, row.job),
    startedBy: startedById === null ? null : startedBy,
    stoppedBy: stoppedById === null ? null : stoppedBy,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
  }));
}

/** The run `where` picks, which the caller has just saved, as {@link readRuns} answers it. */
export async function readSavedRun(
  database: Database,
  jobs: readonly Job[],
  where: SQL,
): Promise<PluginJobRun> {
  const [run] = await readRuns(database, jobs, where);
  if (!run) throw new Error('The job run just saved is gone');
  return run;
}

/** `404 plugin_job_run_not_found`. */
export const runNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'plugin_job_run_not_found',
    'There is no such job run of this plugin.',
  );
