import type { PillTone } from '@paperstack/ui/components/pill';
import { formatNumber } from '@/number-format';
import {
  isLive,
  type PluginCommand,
  type PluginEventRunDay,
  type PluginJobRun,
  type PluginJobRuns,
} from '@/plugin-commands';
import { formatDay } from '@/time-format';

// A plugin's job runs in the Jobs section of its page in Settings → Plugins (see the glossary's Job
// run): the words of a live run's card and of the past runs table.

/** A run's counts: "312 of 500 done · 4 failed", the failed part only when any failed. */
export function countsLine(run: PluginJobRun): string {
  const done = `${formatNumber(run.doneCount)} of ${formatNumber(run.itemCount)} done`;
  return run.failedCount > 0 ? `${done} · ${formatNumber(run.failedCount)} failed` : done;
}

/**
 * The line on a live run's card: its counts once its items are listed, else what it waits for
 * ("Waiting to start", "Listing its items…").
 */
export function liveLine(run: PluginJobRun): string {
  if (run.itemCount > 0) return countsLine(run);
  return run.state === 'waiting' ? 'Waiting to start' : 'Listing its items…';
}

/** How much of a run is worked, from 0 to 1. */
export const progressOf = (run: PluginJobRun): number =>
  run.itemCount === 0 ? 0 : (run.doneCount + run.failedCount) / run.itemCount;

/** How a run started, in words: "Command Tidy up", "Event", "Turn-on", "Retry", "List action". */
export function startedHowWords(run: PluginJobRun, commands: readonly PluginCommand[]): string {
  switch (run.startedHow) {
    case 'command':
      return `Command ${commands.find(({ key }) => key === run.command)?.label ?? run.command ?? ''}`.trim();
    case 'event':
      return 'Event';
    case 'turn_on':
      return 'Turn-on';
    case 'retry':
      return 'Retry';
    case 'list_action':
      return 'List action';
  }
}

/** A run's state as a pill. */
export const runStatePills = {
  waiting: { label: 'Waiting', tone: 'neutral' },
  running: { label: 'Running', tone: 'accent' },
  finished: { label: 'Finished', tone: 'success' },
  finished_with_failures: { label: 'Finished with failures', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
  stopped: { label: 'Stopped', tone: 'neutral' },
} as const satisfies Record<PluginJobRun['state'], { label: string; tone: PillTone }>;

/**
 * Why a run ended early, beside its state: who stopped it ("Stopped by Omar Ali", "Plugin turned
 * off", "Job not in this version"), or why it failed; nothing for any other run.
 */
export function endedWhy(run: PluginJobRun): string | undefined {
  switch (run.stoppedWhy) {
    case 'person':
      return `Stopped by ${run.stoppedBy?.name ?? 'someone'}`;
    case 'plugin_off':
      return 'Plugin turned off';
    case 'job_not_in_version':
      return 'Job not in this version';
    case null:
      return run.state === 'failed' ? (run.problem ?? undefined) : undefined;
  }
}

/**
 * The line of one job's event-started runs on one day: "Tag new documents: 38 today, all fine",
 * or with how many didn't go well ("5 yesterday, 1 with failures, 1 failed, 1 stopped").
 */
export function dayLine(day: PluginEventRunDay, now: Date): string {
  const unwell = [
    [day.finishedWithFailuresCount, 'with failures'],
    [day.failedCount, 'failed'],
    [day.stoppedCount, 'stopped'],
  ] as const;
  const outcome =
    day.finishedCount === day.runCount
      ? 'all fine'
      : unwell
          .filter(([count]) => count > 0)
          .map(([count, words]) => `${formatNumber(count)} ${words}`)
          .join(', ');
  return `${day.jobLabel}: ${formatNumber(day.runCount)} ${formatDay(day.day, now)}, ${outcome}`;
}

/** One line of the past runs table: a run, or one job's event-started runs of a day. */
export type PastLine = { run: PluginJobRun } | { day: PluginEventRunDay };

/** The past runs table's lines: `runs`' past runs and event days, the latest first. */
export function pastLines(runs: PluginJobRuns): PastLine[] {
  const timeOf = (line: PastLine) =>
    'run' in line ? (line.run.endedAt ?? line.run.createdAt) : line.day.lastEndedAt;
  return [
    ...runs.pastRuns.map((run): PastLine => ({ run })),
    ...runs.eventRunDays.map((day): PastLine => ({ day })),
  ].sort((one, other) => Date.parse(timeOf(other)) - Date.parse(timeOf(one)));
}

/**
 * `runs` with `run` as a click just answered it (started or stopped): among the live runs while
 * live, else first among the past ones, and as its command's latest run when a command started it.
 */
export function withRun(runs: PluginJobRuns, run: PluginJobRun): PluginJobRuns {
  const others = (list: PluginJobRun[]) => list.filter(({ id }) => id !== run.id);
  const commandRuns = run.command
    ? [...runs.commandRuns.filter(({ command }) => command !== run.command), run]
    : runs.commandRuns;
  // One events started joins its day's line on the next read.
  const pastRuns =
    isLive(run) || run.startedHow === 'event'
      ? others(runs.pastRuns)
      : [run, ...others(runs.pastRuns)];
  const liveRuns = isLive(run) ? [...others(runs.liveRuns), run] : others(runs.liveRuns);
  return { ...runs, commandRuns, liveRuns, pastRuns };
}
