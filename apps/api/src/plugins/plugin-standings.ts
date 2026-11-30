import { Injectable } from '@nestjs/common';
import type { Plugin } from './plugins.schemas.js';
import { PluginsService } from './plugins.service.js';

/** Where a plugin stands in an organization, as Settings → Plugins says. */
export type PluginStanding = 'on' | 'off' | 'held_off';

/**
 * Where `plugin` stands: off while it is turned off (or not installed), held off while it is on
 * but something holds it off, else on.
 */
export function standingOf({
  installed,
  runs,
}: Pick<Plugin, 'installed' | 'runs'>): PluginStanding {
  if (!installed?.enabled) return 'off';
  return runs ? 'on' : 'held_off';
}

/** One plugin as Settings → System names it: its display name, and where it stands. */
export interface StandingPlugin {
  displayName: string;
  standing: PluginStanding;
}

/**
 * Where each plugin found or installed in an organization stands now, for Settings → System's
 * failed event deliveries (ADR 0140): a delivery for a plugin that isn't on can't be retried.
 */
@Injectable()
export class PluginStandings {
  constructor(private readonly plugins: PluginsService) {}

  /** Each plugin found or installed in `organizationId`, by fixed name. */
  async of(organizationId: string): Promise<ReadonlyMap<string, StandingPlugin>> {
    const { plugins } = await this.plugins.list(organizationId);
    return new Map(
      plugins.map((plugin) => [
        plugin.name,
        { displayName: plugin.displayName, standing: standingOf(plugin) },
      ]),
    );
  }
}
