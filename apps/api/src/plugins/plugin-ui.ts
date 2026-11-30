import { HttpStatus, Injectable } from '@nestjs/common';
import type { PluginManifest } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { and, eq } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { Database } from '../database/database.js';
import { installedPlugins, type MembershipRole } from '../database/schema/index.js';
import { roleHolds } from '../roles/actions.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { OfficialPlugins } from './official-plugins.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import { type FramePage, frameAddressOf, PluginFrames } from './plugin-frames.js';
import { installedRowColumns } from './plugin-running.js';
import { addressOf, type PluginUIFile, served, servedName } from './plugin-ui-files.js';
import type { PluginUIList } from './plugin-ui.schemas.js';
import { PluginsService } from './plugins.service.js';

type PluginUI = PluginUIList['plugins'][number];

/** `404 plugin_ui_file_not_found`. */
const noSuchFile = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'plugin_ui_file_not_found',
    'This plugin has no UI file at this address.',
  );

/**
 * What `plugin` adds to the documents list and the document page for someone with `role`, each
 * list in its manifest's order: each entry whose call the role's actions let through (a section with
 * no call needs only `documents.view`, which every role holds), with its call's kind, and each list
 * action whose `needs` the role holds. Buttons and fact lines carry no plugin code, so they show for
 * every plugin; its sections show natively from its UI file addresses when it is official, else in
 * a sandboxed frame from its `frame` page (ADR 0105), and not at all when it has neither; its tab
 * the same way. Never its settings section.
 */
function entriesFor(
  plugin: FoundPlugin,
  role: MembershipRole,
  native: boolean,
  frame: FramePage | undefined,
): PluginUI {
  const { manifest } = plugin;
  const calls = new Map((manifest.calls ?? []).map((call) => [call.key, call]));
  const lets = (key: string | undefined) => {
    const call = key === undefined ? undefined : calls.get(key);
    return key === undefined || (call !== undefined && roleHolds(role, call.needs));
  };
  const buttons = (list: NonNullable<PluginManifest['ui']>['toolbar']) =>
    (list ?? []).flatMap(({ key, label, icon, call, confirm }) => {
      const kind = calls.get(call)?.kind;
      return kind && lets(call) ? [{ key, label, icon, call, kind, confirm: confirm ?? null }] : [];
    });
  const sections = (list: NonNullable<PluginManifest['ui']>['sections'], shown: boolean) =>
    (shown ? (list ?? []) : [])
      .filter((section) => lets(section.call))
      .map(({ key, title, call }) => ({ key, title, call: call ?? null, kind: 'read' as const }));
  const { ui = {} } = manifest;
  return {
    name: manifest.name,
    displayName: manifest.displayName,
    version: manifest.version,
    file: native ? addressOf(manifest.name, plugin.ui, 'file') : null,
    css: native ? addressOf(manifest.name, plugin.ui, 'css') : null,
    frame: frameAddressOf(manifest.name, frame),
    toolbar: buttons(ui.toolbar),
    actions: buttons(ui.actions),
    sections: sections(ui.sections, native || frame !== undefined),
    tabs: sections(ui.tabs, native || frame !== undefined),
    facts: (ui.facts ?? [])
      .filter((fact) => lets(fact.call))
      .map(({ key, label, call }) => ({ key, label, call, kind: 'read' as const })),
    listActions: (ui.listActions ?? [])
      .filter((action) => roleHolds(role, action.needs))
      .map(({ key, label, icon, job, needs, confirm }) => ({
        key,
        label,
        icon,
        job,
        needs,
        confirm: confirm ?? null,
      })),
    rowMenu: buttons(ui.rowMenu),
  };
}

/** `404 plugin_ui_file_not_found` for a frame page, whatever the reason, so it reveals nothing. */
const noSuchFrame = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'plugin_ui_file_not_found',
    'This plugin has no frame page at this address.',
  );

/**
 * The plugin UI of an organization (ADR 0101): what the document page draws for each plugin that
 * runs there, official or not (ADR 0090 decides only how its screens show: natively or in a frame,
 * ADR 0105). The per-document rules (the person's level, the Trash, whether plugins can see the
 * document) are the web app's, from the document answer.
 */
@Injectable()
export class PluginUIService {
  constructor(
    private readonly database: Database,
    private readonly plugins: PluginsService,
    private readonly official: OfficialPlugins,
    private readonly frames: PluginFrames,
  ) {}

  /**
   * For `signedIn`'s organization, each plugin installed, on and not held off (its folder, its fit
   * or its required settings), by name: its entries narrowed to `signedIn`'s role, and its sections
   * with, when official (its name, and its UI files as built), its UI file addresses, else its
   * frame address. Never its settings or scopes.
   */
  async of(signedIn: SignedInContext): Promise<PluginUIList> {
    const { role } = signedIn.membership;
    const running = await this.runningIn(signedIn.membership.organizationId);
    return {
      plugins: running.map((plugin) => {
        const native = this.official.of(plugin) === 'yes';
        return entriesFor(plugin, role, native, native ? undefined : this.frames.of(plugin));
      }),
    };
  }

  /**
   * The frame page of plugin `name` at `fingerprint`, for `signedIn`: only while the plugin is
   * installed, on and not held off in their organization, and isn't official; else a plain `404
   * plugin_ui_file_not_found`, as for an old or unknown fingerprint, never saying which plugins
   * exist.
   */
  async frame(signedIn: SignedInContext, name: string, fingerprint: string): Promise<FramePage> {
    const [plugin] = await this.runningIn(signedIn.membership.organizationId, name);
    const page = plugin && this.official.of(plugin) !== 'yes' ? this.frames.of(plugin) : undefined;
    if (page?.fingerprint !== fingerprint) throw noSuchFrame();
    return page;
  }

  /** The plugins installed in `organizationId` that run there (on, not held off), by name. */
  private async runningIn(organizationId: string, name?: string): Promise<FoundPlugin[]> {
    const rows = await this.database.db
      .select(installedRowColumns)
      .from(installedPlugins)
      .where(
        and(
          eq(installedPlugins.organizationId, organizationId),
          eq(installedPlugins.enabled, true),
          name === undefined ? undefined : eq(installedPlugins.name, name),
        ),
      )
      .orderBy(installedPlugins.name);
    const standings = await this.plugins.running.each(this.database.db, rows);
    return standings.flatMap(({ plugin, runs }) => (runs && plugin ? [plugin] : []));
  }

  /**
   * The UI file of plugin `name` served at `address` (its fingerprint and ending), with its content
   * type: of any plugin whose folder could be read, official or not; else `404
   * plugin_ui_file_not_found`, as for an old or unknown fingerprint.
   */
  async file(name: string, address: string): Promise<{ file: PluginUIFile; type: string }> {
    const plugin = await this.plugins.readable(name);
    for (const kind of ['file', 'css'] as const) {
      const file = plugin?.ui[kind];
      if (file && address === servedName(file, kind)) {
        return { file, type: served[kind].type };
      }
    }
    throw noSuchFile();
  }
}
