'use client';

import { commandRunsOf } from '@/plugin-commands';
import type { Plugin } from '@/plugin-list';
import { DetailsPart } from './details-part';
import { PluginCommandList } from './plugin-command-list';
import { PluginJobList } from './plugin-job-list';
import { usePluginRuns } from './use-plugin-runs';

/**
 * A plugin's background work on its page, for the Owner and Admins: its Commands (when it has any)
 * and, once installed, its Jobs (when it has commands or runs), both from one read of its runs,
 * read again every `refreshMs` while one is live.
 */
export function PluginWork({ plugin, refreshMs = 2000 }: { plugin: Plugin; refreshMs?: number }) {
  const { runs, now, put } = usePluginRuns(plugin.name, refreshMs);
  const anyRuns =
    runs.liveRuns.length > 0 || runs.pastRuns.length > 0 || runs.eventRunDays.length > 0;
  return (
    <>
      {plugin.commands.length > 0 && (
        <DetailsPart title="Commands">
          <PluginCommandList plugin={plugin} runs={commandRunsOf(runs)} now={now} onRun={put} />
        </DetailsPart>
      )}
      {plugin.installed !== null && (plugin.commands.length > 0 || anyRuns) && (
        <DetailsPart title="Jobs">
          <PluginJobList plugin={plugin} runs={runs} now={now} onRun={put} />
        </DetailsPart>
      )}
    </>
  );
}
