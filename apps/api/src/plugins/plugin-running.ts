import { eq } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { installedPlugins } from '../database/schema/index.js';
import type { Secrets } from '../secrets/secrets.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import { NeedsJudge, type UnmetNeed } from './plugin-needs.js';
import { type MissingSetting, missingSettingsOf } from './plugin-required-settings.js';

// Whether a plugin runs in an organization right now, and if not, why (ADR 0077, ADR 0112):
// worked out live from the plugins folder and the saved rows, never saved. Every place that decides
// it asks here (the api's plugin answers, the lifecycle steps, command runs, the worker's event
// handler and job workers, and the held-off token sweep at start-up), so the api, the worker and
// Settings → Plugins never disagree.

/** What the plugins folder says of one plugin, as the api or the worker sees it. */
interface FolderStanding {
  /** The plugin its folder holds, fitting or not, when the folder can be read. */
  readonly plugin: FoundPlugin | undefined;
  /**
   * Whether its folder holds it off: missing, can't be read, doesn't fit, its update failed or its
   * data is newer than it.
   */
  readonly heldOff: boolean;
}

/** The plugins folder as read once for one question: what it says of each plugin, by name. */
export type FolderReading = (name: string) => Promise<FolderStanding>;

/** An installed plugin as saved in its organization. */
export interface InstalledRow {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly enabled: boolean;
}

/** The columns an {@link InstalledRow} is selected with. */
export const installedRowColumns = {
  id: installedPlugins.id,
  organizationId: installedPlugins.organizationId,
  name: installedPlugins.name,
  enabled: installedPlugins.enabled,
};

/** Where an installed plugin stands in its organization right now. */
export interface PluginStanding {
  /** The plugin its folder holds, fitting or not, when the folder can be read. */
  readonly plugin: FoundPlugin | undefined;
  /** Held off by its folder (see {@link FolderStanding.heldOff}). */
  readonly heldByFolder: boolean;
  /** Its required settings that are empty there ("Needs settings"), in the manifest's order. */
  readonly missingSettings: MissingSetting[];
  /**
   * The plugins it needs that aren't running in its organization now, in its manifest's order:
   * while any is, it can't be turned on, and one that is on is held off ("Needs <plugin>").
   */
  readonly unmetNeeds: UnmetNeed[];
  /** Whether anything holds it off, whether it is on or off: so whether it would run if on. */
  readonly heldOff: boolean;
  /** Whether it runs there now: it is on and nothing holds it off. */
  readonly runs: boolean;
}

/**
 * Answers whether installed plugins run in their organization and, if not, why. The folder is
 * read through `readFolder` (the api and the worker each see it their own way); "Needs approval"
 * is never a hold, since a plugin asking for new scopes keeps running on its old approval.
 */
export class PluginRunning {
  constructor(
    private readonly readFolder: () => Promise<FolderReading>,
    private readonly secrets: Secrets,
  ) {}

  /** Where installed plugin `row` stands, its saved settings read through `db`. */
  async of(db: Queryable, row: InstalledRow): Promise<PluginStanding> {
    const [standing] = await this.each(db, [row]);
    if (!standing) throw new Error('One row has one standing');
    return standing;
  }

  /**
   * Where each of `rows` stands, in their order, the folder read once (as `folder`, when the
   * caller read it already) and saved settings read through `db`.
   */
  async each(
    db: Queryable,
    rows: readonly InstalledRow[],
    folder?: FolderReading,
  ): Promise<PluginStanding[]> {
    const reading = folder ?? (await this.readFolder());
    const judge = this.judgeOf(db, reading);
    const standings: PluginStanding[] = [];
    for (const row of rows) {
      const { plugin, heldOff: heldByFolder } = await reading(row.name);
      const missingSettings = await this.missingSettings(db, row, plugin);
      const unmetNeeds = await judge.unmetOf(row.organizationId, plugin?.manifest.requires);
      // "Needs <plugin>" holds it off like any other hold, so holds pass down a chain of needs.
      const heldOff = heldByFolder || missingSettings.length > 0 || unmetNeeds.length > 0;
      standings.push({
        plugin,
        heldByFolder,
        missingSettings,
        unmetNeeds,
        heldOff,
        runs: row.enabled && !heldOff,
      });
    }
    return standings;
  }

  /**
   * The needs of each of `plugins` (installed in `organizationId` or not) that aren't met there,
   * in their order, the folder read once (as `folder`, when the caller read it already).
   */
  async needsOf(
    db: Queryable,
    organizationId: string,
    plugins: readonly FoundPlugin[],
    folder?: FolderReading,
  ): Promise<UnmetNeed[][]> {
    const judge = this.judgeOf(db, folder ?? (await this.readFolder()));
    const needs: UnmetNeed[][] = [];
    for (const plugin of plugins) {
      needs.push(await judge.unmetOf(organizationId, plugin.manifest.requires));
    }
    return needs;
  }

  /** Judges needs on the folder as `reading` says and the rows `db` reads, for one question. */
  private judgeOf(db: Queryable, reading: FolderReading): NeedsJudge {
    return new NeedsJudge({
      folderPlugin: async (name) => (await reading(name)).plugin,
      installedIn: (organizationId) =>
        db
          .select({ ...installedRowColumns, version: installedPlugins.version })
          .from(installedPlugins)
          .where(eq(installedPlugins.organizationId, organizationId)),
      heldOffApartFromNeeds: async (row, plugin) =>
        (await reading(row.name)).heldOff ||
        (await this.missingSettings(db, row, plugin)).length > 0,
    });
  }

  /** The required settings of installed plugin `row` (its folder holding `plugin`) that are empty. */
  private async missingSettings(
    db: Queryable,
    row: InstalledRow,
    plugin: FoundPlugin | undefined,
  ): Promise<MissingSetting[]> {
    return plugin ? missingSettingsOf(db, this.secrets, row, plugin.manifest.settings) : [];
  }
}
