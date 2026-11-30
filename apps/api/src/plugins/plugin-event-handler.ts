import { readEventEntry, scopesHear } from '@octabyte-io/paperstack-plugin-sdk/core';
import { and, eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';
import { installedPlugins } from '../database/schema/index.js';
import {
  type EventHandler,
  HandlerGaveUp,
  type Hearing,
  type NewEvent,
  pluginHandlerName,
} from '../events/event-handler.js';
import type { EventName, StoredEvent } from '../events/event-shapes.js';
import type { SentEvents } from '../events/sent-events.js';
import type { FoundPlugin, PluginCatalogue } from './plugin-catalogue.js';
import type { PluginHost } from './plugin-host.js';
import type { PluginRunning } from './plugin-running.js';

/**
 * A plugin that lists events in its manifest, as one of the worker's handlers (ADR 0067), named
 * `plugin:<name>`. It hears an event it lists only when all of these hold: the plugin was on in the
 * event's organization when the event was saved (so turning it on never replays), plugins may see
 * the event, the plugin's approved scopes cover it, and the plugin didn't cause it. A plugin on but
 * held off (it doesn't fit, its code can't be read, its data is newer than it, or a required
 * setting of it is empty there: "Needs settings") has its events dropped as they arrive; one
 * whose data isn't up to date yet fails its tries until it is. Each
 * event goes to the plugin's own process (ADR 0070) exactly as published, in the version its
 * manifest's entry hears (see the ADR on each plugin naming the version it wants); the SDK's
 * `GiveUp` fails it at once.
 */
class PluginEventHandler implements EventHandler {
  readonly name: string;
  readonly wants: readonly EventName[];
  /** The plugin's process holds each call to the plugin's time limit and grace (ADR 0078). */
  readonly limitsItsTries = true;
  readonly plugin: { name: string; version: string };

  /** The version each event name its manifest lists names (`name@N`); none for a bare name. */
  private readonly versions: ReadonlyMap<string, number | undefined>;

  constructor(
    private readonly found: FoundPlugin,
    private readonly host: PluginHost,
    private readonly running: PluginRunning,
    private readonly sentEvents: SentEvents,
    /** The running PaperStack's version. */
    private readonly paperstackVersion: string,
  ) {
    this.name = pluginHandlerName(found.manifest.name);
    this.plugin = { name: found.manifest.name, version: found.manifest.version };
    const entries = found.manifest.events.map((entry) => readEventEntry(entry));
    this.versions = new Map(entries.map(({ name, version }) => [name, version]));
    this.wants = entries.map(({ name }) => name as EventName);
  }

  /**
   * The version of `name` the plugin hears, from the manifest of the plugin as installed in this
   * worker (read as each event is delivered, so an event still waiting when the plugin was updated
   * arrives in the version its new manifest names): the one its entry names, else for a bare name
   * the version sent at 1.0 (on PaperStack 0.x, the newest).
   */
  versionOf(name: string): number | undefined {
    const major = Number(this.paperstackVersion.split('.')[0]);
    return this.sentEvents.sent.versionHeard(name, this.versions.get(name), major);
  }

  async hearing(tx: Transaction, wanted: readonly NewEvent[]): Promise<Map<string, Hearing>> {
    const { name } = this.found.manifest;
    const organizations = [...new Set(wanted.map(({ organizationId }) => organizationId))];
    // No row lock: a change to whether the plugin hears events (turning it on or off, approving
    // scopes) holds the event reading lock for its last steps instead, so its marks made now are
    // seen there, and a slow clean-up step never keeps the reader (and every handler) waiting.
    const rows = await tx
      .select({
        id: installedPlugins.id,
        organizationId: installedPlugins.organizationId,
        enabled: installedPlugins.enabled,
        switchedAt: installedPlugins.switchedAt,
        approvedScopes: installedPlugins.approvedScopes,
      })
      .from(installedPlugins)
      .where(
        and(
          eq(installedPlugins.name, name),
          inArray(installedPlugins.organizationId, organizations),
        ),
      );
    const byOrganization = new Map(rows.map((row) => [row.organizationId, row]));
    // Held off for any reason ("Needs settings" read under the same lock a save of its settings
    // takes), worked out for each organization it is on in.
    const on = rows.filter((row) => row.enabled).map((row) => ({ ...row, name }));
    const standings = await this.running.each(tx, on);
    const heldOff = new Set(
      on.filter((_, index) => standings[index]?.heldOff === true).map((row) => row.organizationId),
    );
    const heard = new Map<string, Hearing>();
    for (const event of wanted) {
      const saved = byOrganization.get(event.organizationId);
      const onThen =
        saved?.enabled === true &&
        saved.switchedAt !== null &&
        saved.switchedAt.getTime() <= event.happenedAt.getTime();
      if (
        onThen &&
        event.pluginsMaySee &&
        event.doerPluginName !== name &&
        scopesHear(saved.approvedScopes, event.name)
      ) {
        heard.set(event.id, heldOff.has(event.organizationId) ? 'held_off' : 'on');
      }
    }
    return heard;
  }

  async handle(event: StoredEvent): Promise<void> {
    const outcome = await this.host.runEvent(this.found.manifest.name, event);
    if (outcome.ok) return;
    if (outcome.why === 'gave_up') throw new HandlerGaveUp(outcome.reason);
    throw new Error(outcome.reason);
  }
}

/**
 * The handler of each plugin in the plugins folder whose manifest lists events, on or off (ADR
 * 0067): read once, as the worker starts, so the list never changes while it runs.
 */
export function pluginHandlersOf(
  catalogue: PluginCatalogue,
  host: PluginHost,
  running: PluginRunning,
  sentEvents: SentEvents,
): EventHandler[] {
  return catalogue.plugins
    .filter(({ manifest }) => manifest.events.length > 0)
    .map(
      (plugin) =>
        new PluginEventHandler(plugin, host, running, sentEvents, catalogue.paperstackVersion),
    );
}
