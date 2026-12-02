'use client';

import type { ReactNode } from 'react';
import { commandRunsOf } from '@/plugin-commands';
import type { Plugin } from '@/plugin-list';
import { DetailsPart } from './details-part';
import { PluginCommandList } from './plugin-command-list';
import { PluginJobList } from './plugin-job-list';
import { usePluginRuns } from './use-plugin-runs';

/**
 * A plugin's background work on its page, for the Owner and Admins: its Commands (when it has any)
 * and, once installed, its Jobs (when it has commands or runs), both from one read of its runs,
 * read again every `refreshMs` while one is live; `empty` when it shows neither.
 */
export function PluginWork({
  plugin,
  refreshMs = 2000,
  empty,
}: {
  plugin: Plugin;
  refreshMs?: number;
  empty?: ReactNode;
}) {
  const { runs, now, put } = usePluginRuns(plugin.name, refreshMs);
  const anyRuns =
    runs.liveRuns.length > 0 || runs.pastRuns.length > 0 || runs.eventRunDays.length > 0;
  const showsJobs = plugin.installed !== null && (plugin.commands.length > 0 || anyRuns);
  if (plugin.commands.length === 0 && !showsJobs) return empty;
  return (
    <>
      {plugin.commands.length > 0 && (
        <DetailsPart title="Commands">
          <PluginCommandList plugin={plugin} runs={commandRunsOf(runs)} now={now} onRun={put} />
        </DetailsPart>
      )}
      {showsJobs && (
        <DetailsPart title="Jobs">
          <PluginJobList plugin={plugin} runs={runs} now={now} onRun={put} />
        </DetailsPart>
      )}
    </>
  );
}
