import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { organizations, pluginJobRuns } from '../database/schema/index.js';
import { type PluginStanding, standingOf } from './plugin-standings.js';
import { PluginsService } from './plugins.service.js';

/** How many job runs of one installed plugin wait, run and ended with failures, and where it stands. */
export interface PluginJobCount {
  name: string;
  displayName: string;
  waiting: number;
  running: number;
  endedWithFailures: number;
  standing: PluginStanding;
}

/**
 * Counts the job runs of the plugins installed in an organization (ADR 0075), for Settings →
 * System: waiting, running and finished with failures (the runs still kept), per plugin.
 */
@Injectable()
export class PluginJobCounts {
  constructor(
    private readonly database: Database,
    private readonly plugins: PluginsService,
  ) {}

  /**
   * Each plugin installed in `organizationId` with at least one plugin job (in its manifest, or a
   * run still kept when its folder is missing), with its counts and where it stands (as Settings →
   * Plugins says), by display name.
   */
  async of(organizationId: string): Promise<PluginJobCount[]> {
    const inState = (state: string) =>
      sql<number>`(count(*) filter (where ${pluginJobRuns.state} = ${state}))::int`;
    const [{ plugins }, readable, runs] = await Promise.all([
      this.plugins.list(organizationId),
      this.plugins.readablePlugins(),
      this.database.db
        .select({
          name: pluginJobRuns.pluginName,
          waiting: inState('waiting'),
          running: inState('running'),
          endedWithFailures: inState('finished_with_failures'),
        })
        .from(pluginJobRuns)
        .where(eq(pluginJobRuns.organizationId, organizationId))
        .groupBy(pluginJobRuns.pluginName),
    ]);
    const jobsOf = (name: string) =>
      readable.find(({ manifest }) => manifest.name === name)?.manifest.jobs?.length ?? 0;
    const counts = new Map(runs.map((row) => [row.name, row]));
    return plugins
      .flatMap(({ name, displayName, installed, runs }) => {
        const count = counts.get(name);
        if (!installed || (jobsOf(name) === 0 && !count)) return [];
        return {
          name,
          displayName,
          waiting: count?.waiting ?? 0,
          running: count?.running ?? 0,
          endedWithFailures: count?.endedWithFailures ?? 0,
          standing: standingOf({ installed, runs }),
        } satisfies PluginJobCount;
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
  /**
   * Each plugin with plugin jobs installed in any organization, its counts added up across them
   * (the install-wide metrics name no organization), by name. Its standing and display name are
   * those of the first organization it is found in.
   */
  async ofInstall(): Promise<PluginJobCount[]> {
    const all = await this.database.db.select({ id: organizations.id }).from(organizations);
    const each = await Promise.all(all.map(({ id }) => this.of(id)));
    const byName = new Map<string, PluginJobCount>();
    for (const count of each.flat()) {
      const seen = byName.get(count.name);
      byName.set(
        count.name,
        seen
          ? {
              ...seen,
              waiting: seen.waiting + count.waiting,
              running: seen.running + count.running,
              endedWithFailures: seen.endedWithFailures + count.endedWithFailures,
            }
          : count,
      );
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}
