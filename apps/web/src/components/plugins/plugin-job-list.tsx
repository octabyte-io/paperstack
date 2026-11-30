'use client';

import { Button } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { Pill } from '@paperstack/ui/components/pill';
import { ProgressBar } from '@paperstack/ui/components/progress-bar';
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { formatNumber } from '@/number-format';
import {
  type PluginEventRunDay,
  type PluginJobRun,
  type PluginJobRuns,
  stopRun,
} from '@/plugin-commands';
import {
  countsLine,
  dayLine,
  endedWhy,
  liveLine,
  pastLines,
  progressOf,
  runStatePills,
  startedHowWords,
} from '@/plugin-job-runs';
import type { Plugin } from '@/plugin-list';
import { formatAgo } from '@/time-format';
import { PluginRunDetails } from './plugin-run-details';

/** A run's state as a pill. */
function RunState({ run }: { run: PluginJobRun }) {
  const { label, tone } = runStatePills[run.state];
  return <Pill tone={tone}>{label}</Pill>;
}

/** A run's job, as the button that opens its details. */
function OpenRun({ run, onOpen }: { run: PluginJobRun; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Details of this run of ${run.jobLabel}`}
      onClick={onOpen}
      className="block max-w-full truncate rounded-sm text-left text-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      {run.jobLabel}
    </button>
  );
}

/**
 * One past run's row: its job and how it started, its state and why it ended early, its counts
 * and when.
 */
function PastRun({
  run,
  plugin,
  now,
  onOpen,
  inDay = false,
}: {
  run: PluginJobRun;
  plugin: Plugin;
  now: Date | undefined;
  /** Opens the run's details. */
  onOpen: (run: PluginJobRun) => void;
  /** Whether it is shown inside its day's line, indented. */
  inDay?: boolean;
}) {
  const why = endedWhy(run);
  return (
    <tr className="border-b border-line align-top last:border-b-0">
      <td className={inDay ? 'py-2 pr-3 pl-7' : 'px-3 py-2'}>
        <OpenRun
          run={run}
          onOpen={() => {
            onOpen(run);
          }}
        />
        <span className="block text-ink-3">{startedHowWords(run, plugin.commands)}</span>
      </td>
      <td className="px-3 py-2">
        <RunState run={run} />
        {why && <span className="mt-1 block text-ink-3">{why}</span>}
      </td>
      <td className="px-3 py-2">
        <span className="block">{countsLine(run)}</span>
        <span className="block text-ink-3">
          {formatAgo(run.endedAt ?? run.createdAt, now ?? new Date())}
        </span>
      </td>
    </tr>
  );
}

/**
 * One job's event-started runs of a day on one line ("Tag new documents: 38 today, all fine"),
 * which opens into its latest runs.
 */
function EventDay({
  day,
  plugin,
  now,
  onOpen,
}: {
  day: PluginEventRunDay;
  plugin: Plugin;
  now: Date | undefined;
  onOpen: (run: PluginJobRun) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className="border-b border-line last:border-b-0">
        <td colSpan={3} className="px-3 py-2">
          <button
            type="button"
            aria-expanded={open}
            className="flex w-full items-center gap-1.5 text-left text-sm hover:text-accent"
            onClick={() => {
              setOpen((shown) => !shown);
            }}
          >
            <ChevronRight
              aria-hidden
              className={`size-3.5 shrink-0 text-ink-3 transition-transform ${open ? 'rotate-90' : ''}`}
            />
            {dayLine(day, now ?? new Date())}
          </button>
        </td>
      </tr>
      {open &&
        day.runs.map((run) => (
          <PastRun key={run.id} run={run} plugin={plugin} now={now} onOpen={onOpen} inDay />
        ))}
      {open && day.runs.length < day.runCount && (
        <tr className="border-b border-line last:border-b-0">
          <td colSpan={3} className="py-2 pr-3 pl-7 text-ink-3">
            {`Showing the latest ${formatNumber(day.runs.length)} of ${formatNumber(day.runCount)}.`}
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * A plugin's job runs on its page: a card per waiting or running run (its job, "312 of 500 done ·
 * 4 failed", a progress bar and Stop, behind an "are you sure?" saying finished items stay
 * finished), then a table of past runs (job and how it started, state and why it ended early,
 * counts and when), the runs events started grouped per job per day. Clicking a run's job opens its details in a floating panel from the right
 * (see {@link PluginRunDetails}). A run a Stop or a retry answered is handed to `onRun`.
 */
export function PluginJobList({
  plugin,
  runs,
  now,
  onRun,
}: {
  plugin: Plugin;
  runs: PluginJobRuns;
  /** The viewer's clock, once the runs are read in the browser. */
  now: Date | undefined;
  onRun: (run: PluginJobRun) => void;
}) {
  const [asking, setAsking] = useState<PluginJobRun>();
  const [stopping, setStopping] = useState(false);
  const [problems, setProblems] = useState(new Map<string, string>());
  const [opened, setOpened] = useState<PluginJobRun>();
  const [panelOpen, setPanelOpen] = useState(false);
  const { liveRuns, pastRuns } = runs;
  const lines = pastLines(runs);
  // The opened run as last read, so its panel follows it while it runs and ends.
  const shown =
    [...liveRuns, ...pastRuns, ...runs.eventRunDays.flatMap((day) => day.runs)].find(
      ({ id }) => id === opened?.id,
    ) ?? opened;
  const open = (run: PluginJobRun) => {
    setOpened(run);
    setPanelOpen(true);
  };

  const stop = async (run: PluginJobRun) => {
    setStopping(true);
    const outcome = await stopRun(plugin.name, run.id);
    setStopping(false);
    setAsking(undefined);
    setProblems((shown) => {
      const next = new Map(shown);
      if ('problem' in outcome) next.set(run.id, outcome.problem);
      else next.delete(run.id);
      return next;
    });
    if ('run' in outcome) onRun(outcome.run);
  };

  if (liveRuns.length === 0 && lines.length === 0) {
    return <p className="text-sm text-ink-3">No job runs yet.</p>;
  }
  return (
    <>
      {liveRuns.length > 0 && (
        <ul className="space-y-3">
          {liveRuns.map((run) => {
            const problem = problems.get(run.id);
            return (
              <li key={run.id} className="rounded-ctl border border-line bg-surface p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <OpenRun
                      run={run}
                      onOpen={() => {
                        open(run);
                      }}
                    />
                    <RunState run={run} />
                  </span>
                  <Button
                    size="sm"
                    onClick={() => {
                      setAsking(run);
                    }}
                  >
                    Stop
                  </Button>
                </div>
                <p className="mt-1.5 mb-2 text-xs text-ink-3">{liveLine(run)}</p>
                <ProgressBar value={progressOf(run)} label={run.jobLabel} />
                {problem && (
                  <p role="alert" className="mt-1.5 text-xs text-danger">
                    {problem}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {lines.length > 0 && (
        <div className="mt-3 overflow-x-auto rounded-ctl border border-line bg-surface">
          <table aria-label="Past runs" className="w-full text-left text-xs">
            <thead className="text-ink-3">
              <tr className="border-b border-line">
                <th className="px-3 py-2 font-medium">Job</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="px-3 py-2 font-medium">Items</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) =>
                'run' in line ? (
                  <PastRun
                    key={line.run.id}
                    run={line.run}
                    plugin={plugin}
                    now={now}
                    onOpen={open}
                  />
                ) : (
                  <EventDay
                    key={`${line.day.job} ${line.day.day}`}
                    day={line.day}
                    plugin={plugin}
                    now={now}
                    onOpen={open}
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={asking !== undefined}
        question={`Stop this run of ${asking?.jobLabel ?? ''}?`}
        confirmLabel="Stop run"
        cancelLabel="Keep running"
        danger
        busy={stopping}
        onConfirm={() => {
          if (asking) void stop(asking);
        }}
        onCancel={() => {
          setAsking(undefined);
        }}
      >
        Items it finished stay finished; the rest aren’t worked on. To do them, start the job again.
      </ConfirmDialog>
      <FloatingPanel
        open={panelOpen && shown !== undefined}
        onClose={() => {
          setPanelOpen(false);
        }}
        label={`Details of this run of ${shown?.jobLabel ?? 'the job'}`}
        title="Job run"
        closeLabel="Close run details"
      >
        {shown && (
          <PluginRunDetails
            key={shown.id}
            plugin={plugin}
            run={shown}
            onRetried={(run) => {
              onRun(run);
              open(run);
            }}
          />
        )}
      </FloatingPanel>
    </>
  );
}
