'use client';

import { Button } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { useState } from 'react';
import {
  commandLine,
  isLive,
  type PluginCommand,
  type PluginJobRun,
  runCommand,
} from '@/plugin-commands';
import type { Plugin } from '@/plugin-list';

/**
 * A plugin's commands on its page: one button per command with its description and a line under
 * it (its last run's outcome from `runs`, by command key, "Running…" while its run is live, or
 * "Turn the plugin on to use this." while the plugin is off), greyed out while it can't run. A
 * command with a `confirm` text asks "are you sure?" first, with Cancel and Run. A run a click
 * started is handed to `onRun`.
 */
export function PluginCommandList({
  plugin,
  runs,
  now,
  onRun,
}: {
  plugin: Plugin;
  runs: Map<string, PluginJobRun>;
  /** The viewer's clock, once the runs are read in the browser. */
  now: Date | undefined;
  onRun: (run: PluginJobRun) => void;
}) {
  const [asking, setAsking] = useState<PluginCommand>();
  const [starting, setStarting] = useState<string>();
  const [problems, setProblems] = useState(new Map<string, string>());
  const on = plugin.state === 'enabled';

  const start = async (command: PluginCommand) => {
    setStarting(command.key);
    const outcome = await runCommand(plugin.name, command.key);
    setStarting(undefined);
    setAsking(undefined);
    setProblems((shown) => {
      const next = new Map(shown);
      if ('problem' in outcome) next.set(command.key, outcome.problem);
      else next.delete(command.key);
      return next;
    });
    if ('run' in outcome) onRun(outcome.run);
  };

  return (
    <>
      <ul className="space-y-3">
        {plugin.commands.map((command) => {
          const run = runs.get(command.key);
          const line = commandLine(run, { on, now: now ?? new Date() });
          const problem = problems.get(command.key);
          return (
            <li key={command.key} className="rounded-ctl border border-line bg-surface p-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm text-ink-2">{command.description}</p>
                <Button
                  size="sm"
                  disabled={!on || isLive(run) || starting === command.key}
                  onClick={() => {
                    if (command.confirm === null) void start(command);
                    else setAsking(command);
                  }}
                >
                  {command.label}
                </Button>
              </div>
              {line && <p className="mt-1.5 text-xs text-ink-3">{line}</p>}
              {problem && (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {problem}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={asking !== undefined}
        question={asking?.confirm ?? ''}
        confirmLabel="Run"
        busy={asking !== undefined && starting === asking.key}
        onConfirm={() => {
          if (asking) void start(asking);
        }}
        onCancel={() => {
          setAsking(undefined);
        }}
      >
        {asking?.description}
      </ConfirmDialog>
    </>
  );
}
