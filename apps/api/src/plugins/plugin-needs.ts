import { HttpStatus } from '@nestjs/common';
import { versionMeets } from '@octabyte-io/paperstack-plugin-sdk/core';
import { ProblemException } from '../api-pattern/problem.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import type { PluginDependent, UnmetPluginNeed } from './plugin-needs.schemas.js';

// The plugins a plugin needs (its manifest's `requires`, ADR 0112): a need is met only while the
// needed plugin runs right now in the same organization. Worked out live, never saved.

/** Why a need isn't met (see {@link UnmetPluginNeed}). */
type NeedProblem = UnmetPluginNeed['problem'];

/** A need that isn't met: the needed plugin, the range asked for, why, and its version there now. */
export interface UnmetNeed {
  readonly name: string;
  readonly range: string;
  readonly problem: NeedProblem;
  /** The version taken in, else the one in the plugins folder; empty when there is none. */
  readonly version: string;
  /** Why, as the words in brackets after the need: "it is off", "1.0.0 is here". */
  readonly why: string;
}

/** An unmet need with the needed plugin's display name, as answers show it. */
export interface NamedUnmetNeed extends UnmetNeed {
  readonly displayName: string;
}

/** An installed plugin as a need is judged by: its switch and the version taken in. */
export interface InstalledVersion {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly version: string;
}

/** Where the facts the needs of plugins are judged on are read, for one question. */
export interface NeedsFacts {
  /** The readable plugin `name` the plugins folder holds, fitting or not, if any. */
  folderPlugin(name: string): Promise<FoundPlugin | undefined>;
  /** The plugins installed in `organizationId`. */
  installedIn(organizationId: string): Promise<readonly InstalledVersion[]>;
  /** Whether installed plugin `row` is held off for a reason other than its needs. */
  heldOffApartFromNeeds(row: InstalledVersion, plugin: FoundPlugin | undefined): Promise<boolean>;
}

/**
 * Judges the needs of plugins in their organizations for one question, reading each organization's
 * installed plugins, and working out each needed plugin's holds, once.
 */
export class NeedsJudge {
  private readonly installed = new Map<string, Promise<readonly InstalledVersion[]>>();
  private readonly holds = new Map<string, Promise<boolean>>();

  constructor(private readonly facts: NeedsFacts) {}

  /** The needs among `requires` (a manifest's) that aren't met in `organizationId`, in its order. */
  async unmetOf(
    organizationId: string,
    requires: Readonly<Record<string, string>> | undefined,
    through: ReadonlySet<string> = new Set(),
  ): Promise<UnmetNeed[]> {
    const unmet: UnmetNeed[] = [];
    for (const [name, range] of Object.entries(requires ?? {})) {
      const need = await this.judge(organizationId, name, range, through);
      if (need) unmet.push(need);
    }
    return unmet;
  }

  /** Why plugin `name` in `organizationId` doesn't meet a need of `range`; nothing when it does. */
  private async judge(
    organizationId: string,
    name: string,
    range: string,
    through: ReadonlySet<string>,
  ): Promise<UnmetNeed | undefined> {
    const plugin = await this.facts.folderPlugin(name);
    const row = (await this.installedOf(organizationId)).find((saved) => saved.name === name);
    if (!plugin) return unmetNeed(name, range, 'missing', '');
    const version = row?.version ?? plugin.manifest.version;
    const unmet = (problem: NeedProblem) => unmetNeed(name, range, problem, version);
    if (!versionMeets(range, version)) return unmet('wrong_version');
    if (!row) return unmet('not_installed');
    if (!row.enabled) return unmet('off');
    // Its folder's version not taken in yet (the worker may start on a new folder before the api
    // takes it in, or its take-in failed) holds it off for its dependents: they never run against
    // a version nobody has checked their needs on.
    if (row.version !== plugin.manifest.version) return unmet('held_off');
    if (await this.heldOff(row, plugin, through)) return unmet('held_off');
    return undefined;
  }

  /** Whether installed plugin `row` is held off, its own needs counted (a loop holds it off). */
  private heldOff(
    row: InstalledVersion,
    plugin: FoundPlugin,
    through: ReadonlySet<string>,
  ): Promise<boolean> {
    if (through.has(row.name)) return Promise.resolve(true);
    const key = `${row.organizationId}/${row.name}`;
    let held = this.holds.get(key);
    if (!held) {
      held = (async () =>
        (await this.facts.heldOffApartFromNeeds(row, plugin)) ||
        (
          await this.unmetOf(
            row.organizationId,
            plugin.manifest.requires,
            new Set([...through, row.name]),
          )
        ).length > 0)();
      this.holds.set(key, held);
    }
    return held;
  }

  private installedOf(organizationId: string): Promise<readonly InstalledVersion[]> {
    let rows = this.installed.get(organizationId);
    if (!rows) {
      rows = this.facts.installedIn(organizationId);
      this.installed.set(organizationId, rows);
    }
    return rows;
  }
}

/** A dependent plugin installed in an organization: one whose manifest needs another. */
export interface Dependent extends PluginDependent {
  readonly enabled: boolean;
}

/**
 * The installed plugins among `installed` (each with the readable plugin its folder holds, if any)
 * whose manifest needs plugin `name`, by name, each named by `displayNameOf`.
 */
export function neededByOf(
  name: string,
  installed: readonly {
    row: { name: string; enabled: boolean };
    plugin: FoundPlugin | undefined;
  }[],
  displayNameOf: (name: string) => string,
): Dependent[] {
  return installed
    .filter(({ plugin }) => plugin?.manifest.requires?.[name] !== undefined)
    .map(({ row }) => ({
      name: row.name,
      displayName: displayNameOf(row.name),
      enabled: row.enabled,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The installed plugins among `installed` (each with the readable plugin its folder holds, if any)
 * that need plugin `name`, directly or down a chain of needs, nearest first.
 */
export function dependentsDownOf<Row extends { name: string }>(
  name: string,
  installed: readonly { row: Row; plugin: FoundPlugin | undefined }[],
): Row[] {
  const reached = new Set([name]);
  const down: Row[] = [];
  const needed = [name];
  for (let index = 0; index < needed.length; index += 1) {
    const each = needed[index] ?? '';
    for (const { row, plugin } of installed) {
      if (reached.has(row.name) || plugin?.manifest.requires?.[each] === undefined) continue;
      reached.add(row.name);
      down.push(row);
      needed.push(row.name);
    }
  }
  return down;
}

/** Why each unmet need isn't met, as the words in brackets after it. */
const because: Record<NeedProblem, (version: string) => string> = {
  missing: () => 'it isn’t in the plugins folder',
  not_installed: () => 'it isn’t installed',
  off: () => 'it is off',
  held_off: () => 'it is held off',
  wrong_version: (version) => `${version} is here`,
};

/** Need `name` of `range` not met for `problem`, its version there now being `version`. */
const unmetNeed = (
  name: string,
  range: string,
  problem: NeedProblem,
  version: string,
): UnmetNeed => ({ name, range, problem, version, why: because[problem](version) });

/** An unmet need with why, as refusals word it: "OCR >=1.2.0 (it is off)". */
export const unmetNeedWords = (
  need: Pick<NamedUnmetNeed, 'displayName' | 'range' | 'why'>,
): string => `${need.displayName} ${need.range} (${need.why})`;

/** `items` as words: "A", "A and B", "A, B and C". */
export function andList(items: readonly string[]): string {
  const last = items.at(-1) ?? '';
  return items.length <= 1 ? last : `${items.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * `409 plugin_has_dependents`: plugin `displayName` can't be uninstalled while each of
 * `dependents`, installed and needing it, is; every one is named and listed in `dependents`.
 */
export function hasDependents(
  displayName: string,
  dependents: readonly Dependent[],
): ProblemException {
  const one = dependents.length === 1;
  const names = andList(dependents.map((dependent) => dependent.displayName));
  return dependentsProblem(
    'plugin_has_dependents',
    one
      ? `${displayName} can’t be uninstalled while ${names}, which needs it, is installed. Uninstall it first.`
      : `${displayName} can’t be uninstalled while ${names}, which need it, are installed. Uninstall them first.`,
    dependents,
  );
}

/**
 * `409 plugin_is_needed`: turning plugin `displayName` off would hold off the running plugins
 * `dependents` (down the whole chain, nearest first), every one named and listed in `dependents`.
 */
export function isNeeded(
  displayName: string,
  dependents: readonly PluginDependent[],
): ProblemException {
  return dependentsProblem('plugin_is_needed', isNeededDetail(displayName, dependents), dependents);
}

/**
 * Why turning plugin `displayName` off needs a yes: "Turning OCR off also holds off AI and
 * Summaries, which need it." (`dependents` running down the whole chain, nearest first).
 */
export function isNeededDetail(displayName: string, dependents: readonly PluginDependent[]) {
  const names = dependents.map((dependent) => dependent.displayName);
  return `Turning ${displayName} off also holds off ${andList(names)}, which ${names.length === 1 ? 'needs' : 'need'} it.`;
}

/** A `409` problem `code` saying `detail`, listing `dependents` by name and display name. */
function dependentsProblem(
  code: 'plugin_has_dependents' | 'plugin_is_needed',
  detail: string,
  dependents: readonly PluginDependent[],
): ProblemException {
  return new ProblemException(HttpStatus.CONFLICT, code, detail, {
    members: {
      dependents: dependents.map(({ name, displayName: shown }) => ({
        name,
        displayName: shown,
      })),
    },
  });
}

/**
 * `409 plugin_needs_plugins`: plugin `displayName` `cantBe` (such as "can’t be turned on") until
 * it has each of `needs`, every one named with its range and why, and listed in `needs`.
 */
export function needsPlugins(
  displayName: string,
  cantBe: string,
  needs: readonly NamedUnmetNeed[],
): ProblemException {
  const each = needs.map(unmetNeedWords);
  return new ProblemException(
    HttpStatus.CONFLICT,
    'plugin_needs_plugins',
    `${displayName} ${cantBe} until it has ${andList(each)}.`,
    {
      members: {
        needs: needs.map(({ name, displayName: shown, range, problem, version, why }) => ({
          name,
          displayName: shown,
          range,
          problem,
          version,
          why,
        })),
      },
    },
  );
}
