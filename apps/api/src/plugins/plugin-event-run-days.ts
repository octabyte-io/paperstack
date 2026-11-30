import { and, count, desc, eq, inArray, lte, max, not, sql } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { liveJobRunStates, pluginJobRuns } from '../database/schema/index.js';

/** How many groups of event-started runs the plugin's page lists, and how many runs each. */
const daysListed = 20;
const runsPerDay = 25;

/** One job's event-started runs that ended on one day: the counts, and its latest runs' ids. */
export interface EventRunDay {
  job: string;
  /** As `YYYY-MM-DD`. */
  day: string;
  runCount: number;
  finishedCount: number;
  finishedWithFailuresCount: number;
  failedCount: number;
  stoppedCount: number;
  lastEndedAt: Date;
  runIds: string[];
}

/**
 * The runs of install row `installedPluginId` its event handlers started that ended, grouped per
 * job per day (judged in time zone `tz`), the latest 20 groups, the latest first (ADR 0075): busy
 * offices start hundreds of tiny runs a day, which the plugin's page shows as one line each day.
 */
export async function eventRunDaysOf(
  db: Queryable,
  installedPluginId: string,
  tz: string,
): Promise<EventRunDay[]> {
  // Worked out once, in a subquery, so grouping by it groups by the very same expression.
  const ended = db
    .select({
      id: pluginJobRuns.id,
      job: pluginJobRuns.job,
      state: pluginJobRuns.state,
      endedAt: pluginJobRuns.endedAt,
      day: sql<string>`(${pluginJobRuns.endedAt} at time zone ${tz})::date::text`.as('day'),
    })
    .from(pluginJobRuns)
    .where(
      and(
        eq(pluginJobRuns.installedPluginId, installedPluginId),
        eq(pluginJobRuns.startedHow, 'event'),
        not(inArray(pluginJobRuns.state, liveJobRunStates)),
      ),
    )
    .as('ended');
  const inState = (state: string) =>
    sql<number>`(count(*) filter (where ${ended.state} = ${state}))::int`;
  const groups = await db
    .select({
      job: ended.job,
      day: ended.day,
      runCount: count(),
      finishedCount: inState('finished'),
      finishedWithFailuresCount: inState('finished_with_failures'),
      failedCount: inState('failed'),
      stoppedCount: inState('stopped'),
      lastEndedAt: max(ended.endedAt),
    })
    .from(ended)
    .groupBy(ended.job, ended.day)
    .orderBy(desc(max(ended.endedAt)), ended.job)
    .limit(daysListed);
  if (groups.length === 0) return [];
  const ranked = db
    .select({
      id: ended.id,
      job: ended.job,
      day: ended.day,
      place:
        sql<number>`row_number() over (partition by ${ended.job}, ${ended.day} order by ${ended.endedAt} desc, ${ended.id} desc)`.as(
          'place',
        ),
    })
    .from(ended)
    .as('ranked');
  const latest = await db
    .select({ id: ranked.id, job: ranked.job, day: ranked.day })
    .from(ranked)
    .where(lte(ranked.place, runsPerDay))
    .orderBy(ranked.place);
  return groups.map(({ lastEndedAt, ...group }) => ({
    ...group,
    lastEndedAt: lastEndedAt ?? new Date(0),
    runIds: latest
      .filter(({ job, day }) => job === group.job && day === group.day)
      .map(({ id }) => id),
  }));
}
