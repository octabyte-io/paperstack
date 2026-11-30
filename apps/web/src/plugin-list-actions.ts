import { levelOfNeeds } from '@octabyte-io/paperstack-plugin-sdk/core';
import { listActionLimits } from '@paperstack/limits';
import type { Document } from '@/document-list';
import { Problem, serverTroubleText } from '@/form-problem';
import { levelVerbs, reaches } from '@/levels';
import type { components } from '@/lib/api/schema.gen';
import { formatNumber } from '@/number-format';
import { byShownName, type PluginUI } from '@/plugin-ui';

// Plugin list actions in the documents list's selection bar (ADR 0110, ADR 0111): which show, in
// what order, how the selection gates each, and the words of their start and their run's end.

/** A plugin's list action, as `plugin-ui` lists it. */
type PluginListAction = components['schemas']['PluginUIListAction'];

/** A run a list action started, as its starter reads it. */
export type StartedRun = components['schemas']['StartedPluginJobRun'];

/** A list action of a plugin. */
export interface ListActionOn {
  plugin: PluginUI;
  action: PluginListAction;
}

/** Each list action of `plugins` in its order: plugins A–Z by shown name, then fixed name, then manifest order. */
export function listActionEntries(plugins: readonly PluginUI[]): ListActionOn[] {
  return [...plugins]
    .sort(byShownName)
    .flatMap((plugin) => plugin.listActions.map((action) => ({ plugin, action })));
}

/** How a list action shows for a selection: with a short count and why, when greyed out. */
export type ListActionLook =
  { shows: 'enabled' } | { shows: 'disabled'; count?: string; note: string } | { shows: 'hidden' };

/**
 * How `entry` shows for the `selected` documents: hidden when none allows it (the person lacks the
 * level its `needs` implies, or plugins can't see it); greyed out past 1,000 documents; greyed out
 * with "3 of 4" and why when only some do ("You can't edit 1 of the selected documents", "Auto-tag
 * can't see 2 of the selected documents"); else enabled.
 */
export function listActionLook(
  { plugin, action }: ListActionOn,
  selected: readonly Document[],
): ListActionLook {
  const level = levelOfNeeds(action.needs);
  const unseen = selected.filter(({ pluginsCanSee }) => !pluginsCanSee).length;
  const short = selected.filter(
    ({ pluginsCanSee, level: has }) => pluginsCanSee && !reaches(has, level),
  ).length;
  const allowed = selected.length - unseen - short;
  if (allowed === 0) return { shows: 'hidden' };
  if (selected.length > listActionLimits.mostDocuments)
    return {
      shows: 'disabled',
      note: `Select at most ${formatNumber(listActionLimits.mostDocuments)} documents`,
    };
  if (allowed === selected.length) return { shows: 'enabled' };
  const why = [
    short > 0 && `You can't ${levelVerbs[level]} ${String(short)} of the selected documents`,
    unseen > 0 && `${plugin.displayName} can't see ${String(unseen)} of the selected documents`,
  ].filter((each) => each !== false);
  return {
    shows: 'disabled',
    count: `${String(allowed)} of ${String(selected.length)}`,
    note: why.join('. '),
  };
}

/** "20 documents", or "1 document". */
const documentsWord = (count: number) =>
  `${formatNumber(count)} ${count === 1 ? 'document' : 'documents'}`;

/** What a start came to: the run started, or why not (`off`: the plugin's items leave the page). */
export type StartOutcome =
  | { kind: 'started'; run: StartedRun; text: string }
  | { kind: 'refused'; text: string; off: boolean };

/** The words for a start refused with `code`, by the plugin's shown name. */
const refusedTexts: Record<string, (name: string) => string> = {
  plugin_needs_settings: (name) => `${name} needs its settings filled in first. Ask an admin.`,
  plugin_too_many_runs: (name) => `${name} is busy. Try again in a while.`,
};

/**
 * What a start of `entry` on `count` documents that the api answered with `status` and `body`
 * (status 0 when it didn't answer) came to. A `409` means the plugin can't run its list actions
 * now: busy, or (`off`) off, held off, or waiting for settings or for other plugins.
 */
export function startOutcome(
  { plugin, action }: ListActionOn,
  count: number,
  status: number,
  body: unknown,
): StartOutcome {
  if (status === 201 || status === 200)
    return {
      kind: 'started',
      run: body as StartedRun,
      text: `Started ${action.label} on ${documentsWord(count)}`,
    };
  const problem = Problem.safeParse(body).data;
  if (status === 409) {
    const code = problem?.code ?? '';
    const text = refusedTexts[code] ?? (() => `${plugin.displayName} is off right now.`);
    return {
      kind: 'refused',
      text: text(plugin.displayName),
      off: code !== 'plugin_too_many_runs',
    };
  }
  return { kind: 'refused', text: problem?.detail ?? serverTroubleText, off: false };
}

/** Whether `run` is still waiting or being worked on. */
export const runIsLive = ({ state }: StartedRun): boolean =>
  state === 'waiting' || state === 'running';

/** What an ended run of a list action labelled `label` came to, to show as a toast. */
export interface RunEnd {
  tone: 'success' | 'error';
  text: string;
  /** The documents that failed, to select again; none when none did. */
  failed: readonly string[];
}

/**
 * The toast for `run` of `label` once ended: "Re-tag done on 20 documents", "Re-tag failed on 3
 * of 20 documents" (with those to select), or "Re-tag failed" when the run itself failed or was
 * stopped.
 */
export function runEnd(label: string, run: StartedRun): RunEnd {
  if (run.state === 'finished')
    return {
      tone: 'success',
      text: `${label} done on ${documentsWord(run.itemCount)}`,
      failed: [],
    };
  if (run.state === 'finished_with_failures')
    return {
      tone: 'error',
      text: `${label} failed on ${formatNumber(run.failedCount)} of ${documentsWord(run.itemCount)}`,
      failed: run.failedDocumentIds,
    };
  return { tone: 'error', text: `${label} failed`, failed: [] };
}
