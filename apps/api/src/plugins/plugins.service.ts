import { HttpStatus, Injectable } from '@nestjs/common';
import { misfitLine } from '@octabyte-io/paperstack-plugin-sdk/core';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias, type PgColumn } from 'drizzle-orm/pg-core';
import { ProblemException } from '../api-pattern/problem.js';
import { Database } from '../database/database.js';
import { Secrets } from '../secrets/secrets.js';
import { auditEntries, installedPlugins, memberships, users } from '../database/schema/index.js';
import { type Officialness, OfficialPlugins } from './official-plugins.js';
import { addsOf } from './plugin-adds.js';
import { type FoundPlugin, PluginCatalogue, type UnreadableFolder } from './plugin-catalogue.js';
import { PluginCodeProblems } from './plugin-code-problems.js';
import { type FramePage, PluginFrames } from './plugin-frames.js';
import { settingsSectionOf } from './plugin-settings-section.js';
import { dataNewerRefusal, PluginDataHolds } from './plugin-data-upgrades.js';
import type { MissingSetting } from './plugin-required-settings.js';
import {
  type Dependent,
  dependentsDownOf,
  type NamedUnmetNeed,
  neededByOf,
  type UnmetNeed,
} from './plugin-needs.js';
import {
  type FolderReading,
  type InstalledRow,
  installedRowColumns,
  PluginRunning,
  type PluginStanding,
} from './plugin-running.js';
import type { InstalledPlugin, Plugin, PluginList } from './plugins.schemas.js';

const installer = alias(users, 'installer');
const switcher = alias(users, 'switcher');
const approver = alias(users, 'approver');

/** A user an installed plugin names, deactivated when their membership in its organization is. */
export const refOf = <Id extends PgColumn, Name extends PgColumn>(user: {
  id: Id;
  name: Name;
}) => ({
  id: user.id,
  name: user.name,
  deactivated: sql<boolean>`exists (
    select 1 from ${memberships}
    where ${memberships.userId} = ${user.id}
      and ${memberships.organizationId} = ${installedPlugins.organizationId}
      and ${memberships.deactivatedAt} is not null)`,
});

/** The plugins installed in an organization, each with the people it names. */
const savedRows = {
  id: installedPlugins.id,
  organizationId: installedPlugins.organizationId,
  name: installedPlugins.name,
  version: installedPlugins.version,
  enabled: installedPlugins.enabled,
  installedAt: installedPlugins.installedAt,
  installedBy: refOf(installer),
  switchedAt: installedPlugins.switchedAt,
  switchedBy: refOf(switcher),
  approvedScopes: installedPlugins.approvedScopes,
  approvedAt: installedPlugins.approvedAt,
  approvedBy: refOf(approver),
};

/** The saved rows of `organizationId`'s installed plugins (only `name`'s, when given). */
const savedRowsOf = (database: Database, organizationId: string, name?: string) =>
  database.db
    .select(savedRows)
    .from(installedPlugins)
    .innerJoin(installer, eq(installer.id, installedPlugins.installedBy))
    .leftJoin(switcher, eq(switcher.id, installedPlugins.switchedBy))
    .leftJoin(approver, eq(approver.id, installedPlugins.approvedBy))
    .where(
      and(
        eq(installedPlugins.organizationId, organizationId),
        name === undefined ? undefined : eq(installedPlugins.name, name),
      ),
    );

/** What is saved of an installed plugin in its organization. */
export type SavedRow = Awaited<ReturnType<typeof savedRowsOf>>[number];

/** The plugin named `name` among `plugins`, if any. */
const named = (plugins: readonly FoundPlugin[], name: string): FoundPlugin | undefined =>
  plugins.find((plugin) => plugin.manifest.name === name);

const installedOf = (row: SavedRow, missingSettings: MissingSetting[] = []): InstalledPlugin => ({
  version: row.version,
  enabled: row.enabled,
  installedAt: row.installedAt.toISOString(),
  installedBy: row.installedBy,
  switchedAt: row.switchedAt?.toISOString() ?? null,
  switchedBy: row.switchedBy,
  approvedScopes: row.approvedScopes,
  approvedAt: row.approvedAt?.toISOString() ?? null,
  approvedBy: row.approvedBy,
  missingSettings,
});

/** The plugins folder as the api reads it from `plugins`, its readable plugins (fitting or not). */
const readingOf =
  (plugins: readonly FoundPlugin[]): FolderReading =>
  (name) => {
    const plugin = named(plugins, name);
    return Promise.resolve({ plugin, heldOff: plugin?.fit.fits !== true });
  };

/** What the Owner and Admins see of the plugins PaperStack found at start-up. */
@Injectable()
export class PluginsService {
  /** Whether an installed plugin runs in its organization now, as the api sees the folder. */
  readonly running: PluginRunning;

  constructor(
    private readonly catalogue: PluginCatalogue,
    private readonly database: Database,
    private readonly codeProblems: PluginCodeProblems,
    private readonly dataHolds: PluginDataHolds,
    private readonly official: OfficialPlugins,
    private readonly frames: PluginFrames,
    secrets: Secrets,
  ) {
    this.running = new PluginRunning(async () => readingOf(await this.readablePlugins()), secrets);
  }

  /**
   * Every plugin found, with what is saved of it in `organizationId`, every plugin installed there
   * whose folder is missing or can't be read, and every unreadable folder.
   */
  async list(organizationId: string): Promise<Omit<PluginList, 'kept'>> {
    const rows = await savedRowsOf(this.database, organizationId);
    const saved = new Map(rows.map((row) => [row.name, row]));
    const folders = await this.folders();
    const notFound = rows.filter((row) => !named(folders.plugins, row.name));
    const names = await this.lastDisplayNames(organizationId, [
      ...notFound.map((row) => row.name),
      ...this.unfoundNeeds(folders.plugins),
    ]);
    const found = folders.plugins.filter((plugin) => saved.has(plugin.manifest.name));
    const reading = readingOf(folders.plugins);
    const standings = await this.running.each(
      this.database.db,
      found.flatMap((plugin) => saved.get(plugin.manifest.name) ?? []),
      reading,
    );
    const standing = new Map(
      found.map((plugin, index) => [plugin.manifest.name, standings[index]]),
    );
    const needs = await this.running.needsOf(
      this.database.db,
      organizationId,
      folders.plugins,
      reading,
    );
    const dependents = installedWith(rows, folders.plugins);
    const nameOf = (name: string) => this.neededName(name, names);
    const plugins = [
      ...folders.plugins.map((plugin, index) =>
        pluginOf(
          plugin,
          this.official.of(plugin),
          this.frames.of(plugin),
          {
            requires: this.requiresOf(plugin, names),
            unmetNeeds: this.namedNeeds(needs[index] ?? [], names),
            neededBy: neededByOf(plugin.manifest.name, dependents, nameOf),
          },
          saved.get(plugin.manifest.name),
          standing.get(plugin.manifest.name),
        ),
      ),
      ...notFound.map((row) =>
        heldOffOf(
          row,
          names.get(row.name),
          folders.unreadable,
          neededByOf(row.name, dependents, nameOf),
        ),
      ),
    ];
    return {
      paperstackVersion: this.catalogue.paperstackVersion,
      plugins: plugins.sort((a, b) => a.name.localeCompare(b.name)),
      unreadable: folders.unreadable.map(({ folder, problems }) => ({
        folder,
        problems: [...problems],
      })),
    };
  }

  /**
   * The plugin named `name`, with what is saved of it: a readable one, or one installed in
   * `organizationId` whose folder is missing or can't be read; else `404 plugin_not_found`.
   */
  async get(organizationId: string, name: string): Promise<Plugin> {
    const folders = await this.folders();
    const found = named(folders.plugins, name);
    const rows = await savedRowsOf(this.database, organizationId);
    const saved = rows.find((row) => row.name === name);
    const neededBy = await this.neededByAmong(
      organizationId,
      name,
      installedWith(rows, folders.plugins),
    );
    if (found) {
      const names = await this.lastDisplayNames(organizationId, this.unfoundNeeds([found]));
      const reading = readingOf(folders.plugins);
      const standing = saved && (await this.running.each(this.database.db, [saved], reading));
      const [unmet = []] = await this.running.needsOf(
        this.database.db,
        organizationId,
        [found],
        reading,
      );
      return pluginOf(
        found,
        this.official.of(found),
        this.frames.of(found),
        {
          requires: this.requiresOf(found, names),
          unmetNeeds: this.namedNeeds(unmet, names),
          neededBy,
        },
        saved,
        standing?.[0],
      );
    }
    if (!saved) throw notFound();
    const names = await this.lastDisplayNames(organizationId, [name]);
    return heldOffOf(saved, names.get(name), folders.unreadable, neededBy);
  }

  /**
   * The plugins found that can be read, and every folder that can't: those the catalogue found
   * unreadable, those whose code the worker found handling an event their manifest doesn't list
   * (at the version it found it in), and those held off by their data as the api started, in
   * folder order.
   */
  private async folders(): Promise<{
    plugins: FoundPlugin[];
    unreadable: UnreadableFolder[];
  }> {
    const noted = await this.codeProblems.read();
    const plugins: FoundPlugin[] = [];
    const unreadable = [...this.catalogue.unreadable];
    for (const found of this.catalogue.plugins) {
      const { name, version } = found.manifest;
      const note = noted.get(name);
      const hold = this.dataHolds.of(name);
      if (hold) {
        unreadable.push({
          folder: found.folder,
          problems: [hold.problem],
          name,
          heldBy: hold.state,
        });
      } else if (note?.version === version) {
        unreadable.push({ folder: found.folder, problems: note.problems, name });
      } else {
        plugins.push(found);
      }
    }
    unreadable.sort((a, b) => a.folder.localeCompare(b.folder));
    return { plugins, unreadable };
  }

  /** The plugins `plugins` need whose manifests the catalogue doesn't hold. */
  private unfoundNeeds(plugins: readonly FoundPlugin[]): string[] {
    const needs = plugins.flatMap((found) => Object.keys(found.manifest.requires ?? {}));
    return [...new Set(needs)].filter((need) => !this.catalogue.find(need));
  }

  /**
   * The plugins `found` needs, each named by its manifest's display name, else by the last one an
   * entry gave it (among `lastNames`), else by its fixed name.
   */
  private requiresOf(
    found: FoundPlugin,
    lastNames: ReadonlyMap<string, string>,
  ): Plugin['requires'] {
    return Object.entries(found.manifest.requires ?? {}).map(([name, range]) => ({
      name,
      displayName: this.neededName(name, lastNames),
      range,
    }));
  }

  /**
   * The needs of `found` that aren't met in `organizationId` now, each with its display name, as
   * {@link requiresOf} names it.
   */
  async unmetNeedsOf(
    organizationId: string,
    found: FoundPlugin,
    unmet: readonly UnmetNeed[],
  ): Promise<NamedUnmetNeed[]> {
    const names = await this.lastDisplayNames(organizationId, this.unfoundNeeds([found]));
    return this.namedNeeds(unmet, names);
  }

  /** Each of `unmet`, named as {@link requiresOf} names a needed plugin. */
  private namedNeeds(
    unmet: readonly UnmetNeed[],
    lastNames: ReadonlyMap<string, string>,
  ): NamedUnmetNeed[] {
    return unmet.map((need) => ({ ...need, displayName: this.neededName(need.name, lastNames) }));
  }

  /** Needed plugin `name`'s display name: its manifest's, else the last one an entry gave it. */
  private neededName(name: string, lastNames: ReadonlyMap<string, string>): string {
    return this.catalogue.find(name)?.manifest.displayName ?? lastNames.get(name) ?? name;
  }

  /**
   * Why plugin `name` (shown as `displayName`), installed but not readable, is held off, so
   * `cantBe` (such as "it can’t be turned on"), as one sentence.
   */
  heldOffDetail(name: string, displayName: string, cantBe: string): string {
    switch (this.dataHolds.of(name)?.state) {
      case 'update_failed':
        return `The update of ${displayName}’s data failed, so ${cantBe}.`;
      case 'data_newer':
        return `${displayName}’s data is newer than this plugin, so ${cantBe}.`;
      case undefined:
        return `${displayName}’s folder is missing or can’t be read, so ${cantBe}.`;
    }
  }

  /**
   * Why plugin `name` can't be installed though its folder can be read, if its data holds it off:
   * `409 plugin_data_newer`, or `409 plugin_held_off` when the update of its data failed.
   */
  dataHoldRefusal(name: string): ProblemException | undefined {
    const hold = this.dataHolds.of(name);
    const displayName = this.catalogue.find(name)?.manifest.displayName ?? name;
    if (hold?.state === 'data_newer') return dataNewerRefusal(displayName);
    if (hold?.state === 'update_failed') {
      return new ProblemException(
        HttpStatus.CONFLICT,
        'plugin_held_off',
        this.heldOffDetail(name, displayName, 'it can’t be installed'),
      );
    }
    return undefined;
  }

  /** What is saved of plugin `name` in `organizationId`, if it is installed there. */
  async saved(organizationId: string, name: string): Promise<SavedRow | undefined> {
    const [saved] = await savedRowsOf(this.database, organizationId, name);
    return saved;
  }

  /**
   * Every plugin found that can be read, fitting or not: its folder holds one whose code the
   * worker found nothing wrong with (at the version it holds). Any other is held off once installed.
   */
  async readablePlugins(): Promise<FoundPlugin[]> {
    return (await this.folders()).plugins;
  }

  /**
   * The plugins installed in `organizationId` that need plugin `name`, directly or down a chain of
   * needs (so are held off while it doesn't run), nearest first.
   */
  async dependentsDown(organizationId: string, name: string): Promise<InstalledRow[]> {
    const rows = await this.database.db
      .select(installedRowColumns)
      .from(installedPlugins)
      .where(eq(installedPlugins.organizationId, organizationId));
    return dependentsDownOf(name, installedWith(rows, await this.readablePlugins()));
  }

  /**
   * The plugins running now in `organizationId` that need plugin `name`, directly or down a chain
   * of needs, nearest first, each with its display name: those turning it off would hold off.
   */
  async runningDependents(
    organizationId: string,
    name: string,
  ): Promise<(InstalledRow & { displayName: string })[]> {
    const down = await this.dependentsDown(organizationId, name);
    const standings = await this.running.each(this.database.db, down);
    return down.flatMap((row, index) => {
      const standing = standings[index];
      if (!standing?.runs) return [];
      return [{ ...row, displayName: this.neededName(row.name, new Map()) }];
    });
  }

  /** The plugins installed in `organizationId` (on or off) whose manifest needs plugin `name`. */
  async neededBy(organizationId: string, name: string): Promise<Dependent[]> {
    const rows = await this.database.db
      .select({ name: installedPlugins.name, enabled: installedPlugins.enabled })
      .from(installedPlugins)
      .where(eq(installedPlugins.organizationId, organizationId));
    return this.neededByAmong(
      organizationId,
      name,
      installedWith(rows, await this.readablePlugins()),
    );
  }

  /**
   * The plugins among `installed` (installed in `organizationId`) whose manifest needs plugin
   * `name`, named as {@link requiresOf} names a needed plugin.
   */
  private async neededByAmong(
    organizationId: string,
    name: string,
    installed: Parameters<typeof neededByOf>[1],
  ): Promise<Dependent[]> {
    const unfound = installed.flatMap(({ row }) =>
      this.catalogue.find(row.name) ? [] : [row.name],
    );
    const names = await this.lastDisplayNames(organizationId, unfound);
    return neededByOf(name, installed, (each) => this.neededName(each, names));
  }

  /** The readable plugin named `name` (see {@link readablePlugins}), if any. */
  async readable(name: string): Promise<FoundPlugin | undefined> {
    return named(await this.readablePlugins(), name);
  }

  /**
   * The display name plugin `name` had when an entry last named it in `organizationId` (so while
   * its folder is missing or can't be read, the admin still sees the name they know), else its
   * fixed name.
   */
  async lastDisplayName(organizationId: string, name: string): Promise<string> {
    return (await this.lastDisplayNames(organizationId, [name])).get(name) ?? name;
  }

  /** The display name each of the plugins `names` had when an entry last named it, by name. */
  private async lastDisplayNames(organizationId: string, names: string[]) {
    if (names.length === 0) return new Map<string, string>();
    const rows = await this.database.db
      .selectDistinctOn([auditEntries.subjectId], {
        name: auditEntries.subjectId,
        displayName: auditEntries.subjectName,
      })
      .from(auditEntries)
      .where(
        and(
          eq(auditEntries.organizationId, organizationId),
          eq(auditEntries.subjectKind, 'plugin'),
          inArray(auditEntries.subjectId, names),
        ),
      )
      .orderBy(auditEntries.subjectId, desc(auditEntries.happenedAt), desc(auditEntries.id));
    return new Map(rows.map((row) => [row.name, row.displayName]));
  }
}

/**
 * An installed plugin whose folder is missing or can't be read, or that is held off by its data
 * (one of `unreadable` names it), from what is saved of it.
 */
function heldOffOf(
  saved: SavedRow,
  displayName: string | undefined,
  unreadable: readonly UnreadableFolder[],
  neededBy: Dependent[],
): Plugin {
  const naming = unreadable.filter((folder) => folder.name === saved.name);
  const problems = [...new Set(naming.flatMap((folder) => folder.problems))];
  const heldBy = naming.find((folder) => folder.heldBy !== undefined)?.heldBy;
  return {
    name: saved.name,
    displayName: displayName ?? saved.name,
    description: null,
    version: saved.version,
    paperstack: null,
    scopes: [],
    events: [],
    commands: [],
    requires: [],
    unmetNeeds: [],
    neededBy,
    official: 'no',
    adds: [],
    settingsSection: null,
    state: heldBy ?? (problems.length > 0 ? 'cant_be_read' : 'missing'),
    runs: false,
    installed: installedOf(saved),
    problems: problems.length > 0 ? problems : ['Its folder is missing from the plugins folder'],
  };
}

/** `404 plugin_not_found`. */
export const notFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'plugin_not_found',
    'There is no such plugin, or its folder can’t be read.',
  );

/** Where a plugin stands: whether it fits, then what is saved of it. */
function stateOf(fits: boolean, saved: SavedRow | undefined): Plugin['state'] {
  if (!fits) return 'doesnt_fit';
  if (!saved) return 'available';
  return saved.enabled ? 'enabled' : 'installed';
}

/** Each of `rows` (installed plugins) with the readable plugin among `plugins` its folder holds. */
const installedWith = <Row extends { name: string }>(
  rows: readonly Row[],
  plugins: readonly FoundPlugin[],
) => rows.map((row) => ({ row, plugin: named(plugins, row.name) }));

/**
 * A found plugin as the api answers it, with whether it is official (and its frame page, when it
 * has one), how it stands with other plugins (the plugins it needs, those not met and those
 * needing it) and what is saved of it in the organization, if any.
 */
function pluginOf(
  found: FoundPlugin,
  official: Officialness,
  frame: FramePage | undefined,
  { requires, unmetNeeds, neededBy }: Pick<Plugin, 'requires' | 'unmetNeeds' | 'neededBy'>,
  saved: SavedRow | undefined,
  standing: PluginStanding | undefined,
): Plugin {
  const { manifest, fit } = found;
  return {
    name: manifest.name,
    displayName: manifest.displayName,
    description: manifest.description ?? null,
    version: manifest.version,
    paperstack: manifest.paperstack,
    scopes: [...manifest.scopes],
    events: [...manifest.events],
    commands: (manifest.commands ?? []).map(({ key, label, description, confirm }) => ({
      key,
      label,
      description,
      confirm: confirm ?? null,
    })),
    requires,
    unmetNeeds,
    neededBy,
    official,
    adds: addsOf(manifest),
    settingsSection: settingsSectionOf(found, official, frame),
    state: stateOf(fit.fits, saved),
    runs: standing?.runs ?? false,
    installed: saved ? installedOf(saved, standing?.missingSettings) : null,
    problems: fit.fits ? [] : [misfitLine(manifest.displayName, fit)],
  };
}
