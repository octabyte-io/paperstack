import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { Database } from '../database/database.js';
import { installedPlugins } from '../database/schema/index.js';
import { type Scope, scopesAmong } from '../roles/scopes.js';
import type { CallingPlugin } from '../sessions/signed-in.js';
import { PluginCatalogue } from './plugin-catalogue.js';
import type { InstalledRow } from './plugin-running.js';

/** A plugin a screen's request comes through, as found now: who it is and its approval now. */
export interface ScreenPlugin {
  plugin: CallingPlugin;
  scopes: Scope[];
}

/** The one refusal of a plugin header naming no plugin that runs, whatever the reason. */
export const pluginNotEnabled = () =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'plugin_not_enabled',
    'This plugin isn’t on in this organization, so its screen can’t be used.',
  );

/**
 * The refusal of a request through plugin `displayName`'s screen that its approved scopes don't
 * cover: `403 insufficient_scope` naming `scope`, as for a token, without a token's challenge.
 */
export const pluginLacksScope = (displayName: string, scope: Scope) =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'insufficient_scope',
    `${displayName} doesn’t have the \`${scope}\` scope, so its screen can’t do this.`,
  );

/**
 * The plugins requests from plugin screens come through (ADR 0091). Nothing is made or handed out
 * for them: each request names its plugin in the `paperstack-plugin` header, and the plugin is
 * looked up fresh every time, so turning it off, uninstalling it or it being held off refuses the
 * very next request.
 */
@Injectable()
export class PluginScreens {
  constructor(
    private readonly database: Database,
    private readonly catalogue: PluginCatalogue,
  ) {}

  /** Whether an installed plugin that is on runs right now; none does until {@link judgeRunning}. */
  private runs: (plugin: InstalledRow) => Promise<boolean> = () => Promise.resolve(false);

  /**
   * Has {@link find} take only a plugin that `runs` says runs right now (ADR 0077, ADR 0112):
   * nothing holds it off, its folder included.
   */
  judgeRunning(runs: (plugin: InstalledRow) => Promise<boolean>): void {
    this.runs = runs;
  }

  /**
   * Plugin `name` in organization `organizationId`, with its approved scopes as they are now, when
   * it is installed there, on and running; otherwise nothing, the same for every reason.
   */
  async find(organizationId: string, name: string): Promise<ScreenPlugin | undefined> {
    const [found] = await this.database.db
      .select({
        id: installedPlugins.id,
        version: installedPlugins.version,
        scopes: installedPlugins.approvedScopes,
      })
      .from(installedPlugins)
      .where(
        and(
          eq(installedPlugins.organizationId, organizationId),
          eq(installedPlugins.name, name),
          eq(installedPlugins.enabled, true),
        ),
      );
    if (!found) return undefined;
    if (!(await this.runs({ id: found.id, organizationId, name, enabled: true }))) return undefined;
    const displayName = this.catalogue.find(name)?.manifest.displayName ?? name;
    return {
      plugin: { name, displayName, version: found.version },
      scopes: scopesAmong(found.scopes),
    };
  }
}
