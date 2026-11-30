import { errorText } from '../logging/logged-error.js';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { installedPlugins } from '../database/schema/index.js';
import { ErrorReporter } from '../error-reports/error-reporter.js';
import { type FoundPlugin, PluginCatalogue } from './plugin-catalogue.js';
import { pluginFailure } from '../error-reports/plugin-failure.js';
import { PluginCodeProblems } from './plugin-code-problems.js';
import { PLUGIN_DATA_SETTINGS, type PluginDataSettings } from './plugin-data.js';
import { pluginLoginUrl, pluginSchemaOf } from './plugin-logins.js';
import { dataStandingOf } from './plugin-migrations.js';
import type { CallRequest } from './plugin-hook-channel.js';
import {
  type ApiHandOver,
  type DatabaseLogin,
  type HandlerCheck,
  type HandlerOutcome,
  type HookName,
  type HookOutcome,
  type JobItemCall,
  type JobRunCall,
  type ListingOutcome,
  type PluginCallOutcome,
  PluginProcess,
  type PublishedEvent,
} from './plugin-process.js';
import type { AddItems, StartJob } from './plugin-job-start-answers.js';
import { PluginJobStarts, type PluginStartHow } from './plugin-job-starts.js';
import { PluginJobTimings } from './plugin-job-timings.js';
import { PluginRunSettings, type SettingsHandOver } from './plugin-run-settings.js';
import type { FolderReading } from './plugin-running.js';
import { PluginTimings } from './plugin-timings.js';
import { PluginTokenKeeper } from './plugin-token-keeper.js';

/** How a job step went when the plugin's code gives no code for its job. */
export interface NoCode {
  ok: false;
  why: 'no_code';
}

/** Why a plugin whose data doesn't hold every migration of its folder runs nothing here. */
interface DataHeld {
  /** `newer` when its data is newer than its folder; else it may still be brought up to date. */
  newer: boolean;
  reason: string;
}

/** Injection token of the most memory each plugin's process may take, in MB. */
export const PLUGIN_MEMORY_CAP_MB = Symbol('PluginMemoryCapMb');

/** Injection token of the api's private address, which plugins' `ctx.api` calls. */
export const PLUGIN_API_URL = Symbol('PluginApiUrl');

/**
 * The worker's plugin host (ADR 0070): the only place plugin code runs. Each plugin gets one
 * process of its own ({@link PluginProcess}), kept running while the plugin is on in at least one
 * organization, and otherwise started for a hook and stopped once it has nothing to do. As the
 * worker starts, it starts the process of every plugin that is on. The first time a plugin's code
 * loads, its event handlers are checked against its manifest (ADR 0069): a plugin handling an event
 * its manifest doesn't list can't be read, runs nothing more, and is noted for the api to list so.
 * Event delivery hands plugins their events through it too (ADR 0067). A plugin that keeps data
 * gets its plain database login, worked out from the worker's own database address and
 * `SECRETS_KEY`, in its process's first message (ADR 0083); the owner login never leaves here.
 * The worker never migrates: before running such a plugin, it checks that every migration in its
 * folder is in the journal of its data, and holds the plugin off until it is (ADR 0066).
 * A crashed process is simply started again on the plugin's next piece of work.
 */
@Injectable()
export class PluginHost implements OnApplicationBootstrap {
  private readonly logger = new Logger('Plugins');
  private readonly processes = new Map<string, PluginProcess>();
  /** The organizations each plugin is on in, by the plugin's name. */
  private readonly onIn = new Map<string, Set<string>>();
  /** Each plugin's handler check, from the first process that loaded its code. */
  private readonly checks = new Map<string, Promise<void>>();
  /** Why each plugin whose code can't be read can't be, by the plugin's name. */
  private readonly unreadable = new Map<string, string[]>();
  /** The plugins keeping data whose data was found to hold every migration of their folder. */
  private readonly dataReady = new Set<string>();
  /** Why each plugin keeping data whose data doesn't (yet) runs nothing, by the plugin's name. */
  private readonly dataHeld = new Map<string, DataHeld>();
  private closing = false;

  constructor(
    private readonly catalogue: PluginCatalogue,
    private readonly timings: PluginTimings,
    private readonly jobTimings: PluginJobTimings,
    private readonly database: Database,
    private readonly notes: PluginCodeProblems,
    private readonly tokens: PluginTokenKeeper,
    private readonly settings: PluginRunSettings,
    private readonly starts: PluginJobStarts,
    @Inject(PLUGIN_MEMORY_CAP_MB) private readonly memoryCapMb: number,
    @Inject(PLUGIN_API_URL) private readonly apiUrl: string,
    @Inject(PLUGIN_DATA_SETTINGS) private readonly data: PluginDataSettings,
    private readonly reports: ErrorReporter,
  ) {}

  /** Starts the process of every plugin that is on somewhere and that this worker can run. */
  async onApplicationBootstrap(): Promise<void> {
    let enabled: { name: string; organizationId: string }[];
    try {
      enabled = await this.database.db
        .select({ name: installedPlugins.name, organizationId: installedPlugins.organizationId })
        .from(installedPlugins)
        .where(eq(installedPlugins.enabled, true));
    } catch (error) {
      this.logger.error(
        `Could not read which plugins are on; each starts on its next piece of work. ${String(error)}`,
      );
      return;
    }
    for (const { name, organizationId } of enabled) this.switched(name, organizationId, true);
    for (const name of this.onIn.keys()) await this.checkData(name);
    for (const name of this.onIn.keys()) {
      const plugin = this.catalogue.find(name);
      if (!plugin?.fit.fits || this.closing || !this.runnable(name).ok) continue;
      const running = this.processOf(plugin);
      // One whose code can't be read isn't kept running.
      void this.checks.get(name)?.then(() => {
        this.stopWhenIdle(name, running);
      });
    }
  }

  /**
   * Runs `hook` of plugin `name` at `version` for `organizationId` in the plugin's own process and
   * answers how it went. A plugin this worker didn't find at that version, or that doesn't fit,
   * runs nothing. A plugin turned on keeps its process running; once it is off everywhere, its
   * process is stopped when idle. A hook that failed in the plugin's process (it threw, crashed or
   * ran past its time) is reported to the admin's tracker, tagged with the plugin (ADR 0127).
   */
  async runHook(
    name: string,
    version: string,
    hook: HookName,
    organizationId: string,
  ): Promise<HookOutcome> {
    await this.checkData(name);
    const found = this.runnable(name, version);
    if (!found.ok) return found;
    const { plugin } = found;
    const settings = await this.settingsFor(plugin, organizationId);
    if (!('values' in settings)) return settings;
    const running = this.processOf(plugin);
    let outcome: HookOutcome | undefined;
    try {
      // Only `onEnable` may start jobs (ADR 0075); its runs wait until the switch is saved on.
      const startJob =
        hook === 'onEnable' ? this.startJobOf(name, organizationId, 'turn_on') : undefined;
      outcome = await running.runHook(hook, organizationId, settings, startJob);
      if (!outcome.ok && !this.closing) {
        this.reports.report(pluginFailure('hook'), {
          plugin: { name, version: plugin.manifest.version },
        });
      }
      return outcome;
    } finally {
      // The api saves the switch on only after `onEnable` went well, and off before `onDisable`.
      if (hook === 'onEnable' && outcome?.ok) this.switched(name, organizationId, true);
      if (hook === 'onDisable') this.switched(name, organizationId, false);
      this.stopWhenIdle(name, running);
    }
  }

  /**
   * Hands `event` to plugin `name`'s handler for it in the plugin's own process, with a working
   * plugin token of the event's organization for its `ctx.api` (ADR 0072), and answers how it went.
   * A plugin this worker can't run (not found, doesn't fit, can't be read) runs nothing and gets no
   * token; one turned off meanwhile fails the try.
   */
  async runEvent(name: string, event: PublishedEvent): Promise<HandlerOutcome> {
    await this.checkData(name);
    const found = this.runnable(name);
    if (!found.ok) return found;
    const { plugin } = found;
    const token = await this.tokenFor(name, event.organizationId);
    if (typeof token !== 'string') return token;
    const settings = await this.settingsFor(plugin, event.organizationId);
    if (!('values' in settings)) return settings;
    const running = this.processOf(plugin);
    try {
      return await running.runEvent(
        event,
        { url: this.apiUrl, token },
        settings,
        this.startJobOf(name, event.organizationId, 'event'),
      );
    } finally {
      this.stopWhenIdle(name, running);
    }
  }

  /**
   * Runs plugin call `request.call` of plugin `request.plugin` at its version in the plugin's own
   * process (ADR 0086), for the person the api checked, with a working plugin token of the
   * organization for its `ctx.api`, and answers the plugin's answer or how it failed. A plugin this
   * worker can't run runs nothing and gets no token. The jobs it starts are the plugin's own, as an
   * event handler's are.
   */
  async runCall(request: CallRequest): Promise<PluginCallOutcome> {
    const { plugin: name, version, call, organizationId, ...facts } = request;
    await this.checkData(name);
    const found = this.runnable(name, version);
    if (!found.ok) return found;
    const token = await this.tokenFor(name, organizationId);
    if (typeof token !== 'string') return token;
    const settings = await this.settingsFor(found.plugin, organizationId);
    if (!('values' in settings)) return settings;
    const running = this.processOf(found.plugin);
    try {
      return await running.runCall(
        call,
        organizationId,
        facts,
        { url: this.apiUrl, token },
        settings,
        this.startJobOf(name, organizationId, 'event'),
      );
    } finally {
      this.stopWhenIdle(name, running);
    }
  }

  /**
   * Hands one job item of plugin `name` to its item step in the plugin's own process, with a
   * working plugin token of the item's organization (ADR 0075), and answers how it went; a job the
   * plugin's code gives no code for answers `no_code` and runs nothing. A plugin this worker can't
   * run (see {@link mayRun}) runs nothing and gets no token. Each try keeps to the item limit
   * (ADR 0080): answered at the limit, while a late one gets the grace to stop. When `cutOff`
   * fires (its run was stopped), the try is cut off at once the same way. Its `ctx.items.add`
   * calls go to `addItems`.
   */
  runJobItem(
    name: string,
    call: JobItemCall,
    addItems: AddItems,
    cutOff?: AbortSignal,
  ): Promise<HandlerOutcome | NoCode> {
    const { itemLimitMs: limitMs, stopGraceMs: graceMs } = this.jobTimings;
    return this.runJobStep(name, call, (running, api, settings) =>
      running.runJobItem(call, api, settings, { limitMs, graceMs, cutOff }, addItems),
    );
  }

  /**
   * Calls the listing step of plugin `name`'s job `call.job` in the plugin's own process, as
   * {@link runJobItem} works an item, and answers the item ids it returned (`null` when the job has
   * no listing step), within the listing step's own longer limit, cut off as an item is.
   */
  listJobItems(
    name: string,
    call: JobRunCall,
    cutOff?: AbortSignal,
  ): Promise<ListingOutcome | NoCode> {
    const { listingLimitMs: limitMs, stopGraceMs: graceMs } = this.jobTimings;
    return this.runJobStep(name, call, (running, api, settings) =>
      running.listJobItems(call, api, settings, { limitMs, graceMs, cutOff }),
    );
  }

  /** Runs one step of a job run with `step`, as {@link runJobItem} says. */
  private async runJobStep<T>(
    name: string,
    call: JobRunCall,
    step: (running: PluginProcess, api: ApiHandOver, settings: SettingsHandOver) => Promise<T>,
  ): Promise<T | NoCode | Extract<HandlerOutcome, { ok: false }>> {
    await this.checkData(name);
    const found = this.runnable(name);
    if (!found.ok) return found;
    const running = this.processOf(found.plugin);
    try {
      const check = await running.checked;
      if (check && !check.jobs.includes(call.job)) return { ok: false, why: 'no_code' };
      const token = await this.tokenFor(name, call.organizationId);
      if (typeof token !== 'string') return token;
      const settings = await this.settingsFor(found.plugin, call.organizationId);
      if (!('values' in settings)) return settings;
      return await step(running, { url: this.apiUrl, token }, settings);
    } finally {
      this.stopWhenIdle(name, running);
    }
  }

  /** The `ctx.jobs.start` of plugin `name` in `organizationId`, its runs started `how`. */
  private startJobOf(name: string, organizationId: string, how: PluginStartHow): StartJob {
    return (request) => this.starts.start({ ...request, organizationId, name, how });
  }

  /**
   * A working plugin token of plugin `name` in `organizationId` (ADR 0072), or why there is none
   * (the plugin was turned off meanwhile) as a failed outcome.
   */
  private async tokenFor(
    name: string,
    organizationId: string,
  ): Promise<string | Extract<HandlerOutcome, { ok: false }>> {
    try {
      return await this.tokens.tokenFor(name, organizationId);
    } catch (error) {
      return {
        ok: false,
        why: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * `plugin`'s settings in `organizationId` for a run starting now, read afresh (ADR 0074), or a
   * failed outcome saying only that they can't be read: the reason reaches the admin, so why (a
   * database error) goes to the worker's log alone.
   */
  private async settingsFor(
    plugin: FoundPlugin,
    organizationId: string,
  ): Promise<SettingsHandOver | { ok: false; why: 'failed'; reason: string }> {
    try {
      return await this.settings.of(plugin, organizationId);
    } catch (error) {
      this.logger.error(
        `The settings of the plugin ${plugin.manifest.name} in organization ${organizationId} couldn’t be read. ${errorText(error)}`,
      );
      return { ok: false, why: 'failed', reason: 'Its settings couldn’t be read.' };
    }
  }

  /**
   * Whether this worker can run plugin `name` now: it found it, it fits, its code can be read, its
   * data was last found to hold every migration of its folder, and the worker isn't shutting down.
   */
  mayRun(name: string): boolean {
    return this.runnable(name).ok;
  }

  /**
   * Plugin `name` (at `version`, when given), when this worker can run it now; else why not, as a
   * failed outcome: not found, doesn't fit, can't be read, held off by its data, or the worker is
   * shutting down.
   */
  private runnable(
    name: string,
    version?: string,
  ): { ok: true; plugin: FoundPlugin } | { ok: false; why: 'failed'; reason: string } {
    const plugin = this.catalogue.find(name);
    if (!plugin?.fit.fits || (version !== undefined && plugin.manifest.version !== version)) {
      const named = version === undefined ? name : `${name} ${version}`;
      return {
        ok: false,
        why: 'failed',
        reason: `The worker has no ${named} it can run; restart PaperStack.`,
      };
    }
    if (this.closing) return { ok: false, why: 'failed', reason: 'The worker is shutting down.' };
    const problems = this.unreadable.get(name);
    if (problems) {
      return {
        ok: false,
        why: 'failed',
        reason: `The plugin can’t be read: ${problems.join('; ')}`,
      };
    }
    if (plugin.migrations.length > 0 && !this.dataReady.has(name)) {
      const why = this.dataHeld.get(name)?.reason ?? 'Its data hasn’t been checked yet.';
      return { ok: false, why: 'failed', reason: `The plugin is held off: ${why}` };
    }
    return { ok: true, plugin };
  }

  /**
   * Checks, unless it was found so before, that the data of plugin `name` (when it keeps data)
   * holds every migration in its folder, and none the folder lacks; until it does, the plugin runs
   * nothing here. Read on the worker's own pool (core's own login, which may act as the plugin's
   * owner login).
   */
  async checkData(name: string): Promise<void> {
    const plugin = this.catalogue.find(name);
    if (!plugin || plugin.migrations.length === 0 || this.dataReady.has(name)) return;
    let held: DataHeld | undefined;
    let failure: string | undefined;
    try {
      const standing = await dataStandingOf(
        (text) => this.database.db.execute(sql.raw(text)),
        pluginSchemaOf(name),
        plugin.migrations,
      );
      if (standing === 'newer')
        held = { newer: true, reason: 'Its data is newer than this plugin.' };
      if (standing === 'behind') {
        held = {
          newer: false,
          reason:
            'Its data isn’t up to date with this version yet; the api brings it up to date as it starts.',
        };
      }
    } catch (error) {
      // The reason reaches the Owner or Admin, so the error itself is only logged.
      held = { newer: false, reason: 'Its data couldn’t be checked; the worker log says why.' };
      failure = errorText(error);
    }
    if (!held) {
      this.dataHeld.delete(name);
      this.dataReady.add(name);
      return;
    }
    if (this.dataHeld.get(name)?.reason !== held.reason) {
      this.logger.warn(
        `The plugin ${name} is held off: ${held.reason}${failure === undefined ? '' : ` ${failure}`}`,
      );
    }
    this.dataHeld.set(name, held);
  }

  /**
   * Whether plugin `name`'s data is newer than its folder (checked again now unless found fine
   * before), which holds it off until PaperStack restarts with a newer folder.
   */
  async dataNewer(name: string): Promise<boolean> {
    await this.checkData(name);
    return this.dataHeld.get(name)?.newer === true;
  }

  /**
   * The plugins folder as this worker sees it: a plugin is held off by its folder when the worker
   * didn't find it, it doesn't fit, its code can't be read or its data is newer than it. One whose
   * data isn't up to date yet isn't held off here: it fails its tries until it is.
   */
  readonly folderReading: FolderReading = async (name) => {
    const plugin = this.catalogue.find(name);
    const heldOff = !plugin?.fit.fits || this.unreadable.has(name) || (await this.dataNewer(name));
    return { plugin, heldOff };
  };

  /** Stops `running`, plugin `name`'s process, unless it is busy or kept for a plugin that is on. */
  private stopWhenIdle(name: string, running: PluginProcess): void {
    if (running.busy || (this.onIn.has(name) && !this.unreadable.has(name))) return;
    if (this.processes.get(name) === running) this.processes.delete(name);
    void running.stop();
  }

  /**
   * Takes in what loading `plugin`'s code showed: warns of each listed event without a handler,
   * and makes a plugin handling an unlisted event unreadable. Noted for the api either way.
   */
  private async heardCheck(plugin: FoundPlugin, check: HandlerCheck | undefined): Promise<void> {
    const { name, version } = plugin.manifest;
    if (!check) {
      // Not loaded: the next process tries again.
      this.checks.delete(name);
      return;
    }
    for (const event of check.unhandled) {
      this.logger.warn(`The plugin ${name} lists ${event}, but its code has no handler for it`);
    }
    for (const { key } of plugin.manifest.jobs ?? []) {
      if (!check.jobs.includes(key)) {
        this.logger.warn(`The plugin ${name} lists the job ${key}, but its code has none for it`);
      }
    }
    if (check.problems.length > 0) {
      this.unreadable.set(name, check.problems);
      this.logger.error(`The plugin ${name} can’t be read: ${check.problems.join('; ')}`);
    }
    await this.notes.note(name, version, check.problems);
  }

  /** Stops every plugin's process, giving the hooks running the grace to finish first. */
  async stop(): Promise<void> {
    this.closing = true;
    await Promise.all([...this.processes.values()].map((running) => running.stop()));
    await Promise.all(this.checks.values());
  }

  /** Notes plugin `name` as turned on or off in `organizationId`. */
  private switched(name: string, organizationId: string, on: boolean): void {
    const organizations = this.onIn.get(name) ?? new Set<string>();
    if (on) organizations.add(organizationId);
    else organizations.delete(organizationId);
    if (organizations.size > 0) this.onIn.set(name, organizations);
    else this.onIn.delete(name);
  }

  /** `plugin`'s plain database login, when it keeps data (ships plugin migrations). */
  private databaseLoginOf(plugin: FoundPlugin): DatabaseLogin | null {
    if (plugin.migrations.length === 0) return null;
    const { name } = plugin.manifest;
    const { databaseUrl, secretsKey } = this.data;
    return {
      connectionString: pluginLoginUrl(databaseUrl, name, 'plain', secretsKey),
      schema: pluginSchemaOf(name),
    };
  }

  /** The plugin's process, started now unless one is running. */
  private processOf(plugin: FoundPlugin): PluginProcess {
    const { name } = plugin.manifest;
    const running = this.processes.get(name);
    if (running && !running.stopping) return running;
    const started = new PluginProcess(
      plugin,
      this.memoryCapMb,
      this.timings,
      this.databaseLoginOf(plugin),
      () => {
        if (this.processes.get(name) === started) this.processes.delete(name);
      },
    );
    this.processes.set(name, started);
    if (!this.checks.has(name)) {
      this.checks.set(
        name,
        started.checked.then((check) => this.heardCheck(plugin, check)),
      );
    }
    return started;
  }
}
