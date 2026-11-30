import { misfitLine } from '@octabyte-io/paperstack-plugin-sdk/core';
import { HttpStatus, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { installedPlugins, pluginJobRuns } from '../database/schema/index.js';
import { dropPluginMarks } from '../events/drop-plugin-marks.js';
import { holdEventReading } from '../events/event-reading.js';
import { type Scope, scopes } from '../roles/scopes.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import { changingPlugin } from './plugin-change-lock.js';
import { type DataChoice, PluginData } from './plugin-data.js';
import type { HookAnswer } from './plugin-hook-channel.js';
import { PluginHookRequests } from './plugin-hook-requests.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { carryOnRuns, dropTurnOnRuns, queueTurnOnRuns } from './plugin-job-starts.js';
import { stopJobRuns } from './plugin-job-stops.js';
import { hasDependents, isNeeded, needsPlugins } from './plugin-needs.js';
import { needsSettings } from './plugin-required-settings.js';
import type { HookName } from './plugin-process.js';
import type {
  ApprovePluginScopesInput,
  DisablePluginInput,
  EnablePluginInput,
} from './plugins.schemas.js';
import { PluginTokens } from './plugin-tokens.js';
import { notFound, PluginsService, type SavedRow } from './plugins.service.js';

/** How each hook is named to the admin when it fails. */
const stepNames: Record<HookName, string> = {
  onInstall: 'install step',
  onEnable: 'turn-on step',
  onDisable: 'clean-up step',
};

/**
 * The plugin lifecycle (ADR 0077): every change an Owner or Admin makes to a plugin in their
 * organization. Each runs under the plugin's change lock, so a second change to the same plugin
 * while one runs is refused; a step needing the plugin's own code asks the worker to run its hook
 * (ADR 0070), and the api never loads that code itself.
 */
@Injectable()
export class PluginLifecycle {
  constructor(
    private readonly database: Database,
    private readonly plugins: PluginsService,
    private readonly hooks: PluginHookRequests,
    private readonly recorder: AuditRecorder,
    private readonly clock: Clock,
    private readonly pluginTokens: PluginTokens,
    private readonly pluginData: PluginData,
    private readonly queues: PluginJobQueues,
  ) {}

  /**
   * Installs plugin `name` in the caller's organization: sets up its own data when it ships plugin
   * migrations and has none yet, or picks up the data kept from an earlier install, recording
   * whether it did (`keptData`), runs its `onInstall` in the worker, then saves the installed
   * plugin (off), its `plugin.installed` entry and event together. A plugin that can't be read
   * (404), doesn't fit (409), is installed already (409) or whose data is newer than it or failed
   * its update (409) isn't; a failing migration (422) or a failing, timed-out or unanswered hook
   * saves nothing.
   */
  async install(signedIn: SignedInContext, name: string): Promise<void> {
    const readable = await this.plugins.readable(name);
    if (!readable) throw this.plugins.dataHoldRefusal(name) ?? notFound();
    const plugin = this.fitting(readable, 'installed');
    const { organizationId } = signedIn.membership;
    await this.changing(organizationId, name, async () => {
      if (await this.plugins.saved(organizationId, name)) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'plugin_already_installed',
          `${plugin.manifest.displayName} is installed already.`,
        );
      }
      // The plugin's own data is set up first, so its tables are there when its hook runs (ADR 0066).
      await this.pluginData.settingUp(plugin, organizationId, async (keptData) => {
        await this.runHook(plugin, 'onInstall', organizationId);
        const { version, displayName } = plugin.manifest;
        await this.database.db.transaction(async (tx) => {
          await tx.insert(installedPlugins).values({
            organizationId,
            name,
            version,
            installedBy: signedIn.user.id,
          });
          await this.recorder.record(tx, signedIn, {
            activity: 'plugin.installed',
            subject: { kind: 'plugin', id: name, name: displayName },
            details: { version, keptData },
            event: { version, keptData },
          });
        });
      });
    });
  }

  /**
   * Turns plugin `name` on in the caller's organization (ADR 0073, ADR 0077): checks the approval
   * covers every scope it asks for that isn't approved yet (and nothing it doesn't ask for), runs
   * its `onEnable` in the worker, then saves the switch, the approval (who and when, only when it
   * approved something new), the `plugin.enabled` entry and event together. A failing, timed-out
   * or unanswered hook changes nothing. A held-off plugin is never turned on: one that doesn't fit
   * is refused (`409 plugin_doesnt_fit`), as is one whose folder is missing or can't be read
   * (`409 plugin_held_off`). Then one with a plugin it needs not running in the organization is
   * refused, naming every one (`409 plugin_needs_plugins`, ADR 0112), before one with a required
   * setting empty, a required secret that can't be unlocked counting as empty
   * (`409 plugin_needs_settings`), and before its approval is looked at. A refusal writes nothing.
   */
  async enable(signedIn: SignedInContext, name: string, input: EnablePluginInput): Promise<void> {
    const readable = await this.plugins.readable(name);
    if (readable) this.fitting(readable, 'turned on');
    const { organizationId } = signedIn.membership;
    await this.changing(organizationId, name, async () => {
      const saved = await this.savedSwitch(organizationId, name, readable);
      if (!readable) throw await this.folderUnread(organizationId, name, 'it can’t be turned on');
      const plugin = readable;
      const { displayName } = plugin.manifest;
      if (saved.enabled) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'plugin_already_enabled',
          `${displayName} is on already.`,
        );
      }
      const { missingSettings, unmetNeeds } = await this.plugins.running.of(
        this.database.db,
        saved,
      );
      if (unmetNeeds.length > 0) {
        const needs = await this.plugins.unmetNeedsOf(organizationId, plugin, unmetNeeds);
        throw needsPlugins(displayName, 'can’t be turned on', needs);
      }
      if (missingSettings.length > 0) throw needsSettings(missingSettings);
      const newScopes = this.newlyApproved(
        plugin,
        saved.approvedScopes,
        input.approvedScopes,
        true,
      );
      const approvedScopes = scopes.filter(
        (scope) => saved.approvedScopes.includes(scope) || newScopes.includes(scope),
      );
      try {
        await this.runHook(plugin, 'onEnable', organizationId);
        await this.turnOn(signedIn, plugin, saved.id, newScopes, approvedScopes);
      } catch (error) {
        await dropTurnOnRuns(this.database.db, saved.id);
        throw error;
      }
      // The runs `onEnable` started run from now on, and those of the plugins that need it, down
      // the chain, held off meanwhile as "Needs <plugin>", carry on (ADR 0112).
      await queueTurnOnRuns(this.database.db, this.queues, saved.id, name);
      for (const each of await this.plugins.dependentsDown(organizationId, name)) {
        await carryOnRuns(this.database.db, this.queues, each.id, each.name);
      }
    });
  }

  /**
   * Saves plugin `plugin` turned on as install row `installedPluginId`, by the caller, with
   * `approvedScopes` (saved only when `newScopes` holds any), and its `plugin.enabled` entry and
   * event.
   */
  private async turnOn(
    signedIn: SignedInContext,
    plugin: FoundPlugin,
    installedPluginId: string,
    newScopes: readonly Scope[],
    approvedScopes: Scope[],
  ): Promise<void> {
    const { name, version, displayName } = plugin.manifest;
    await this.database.db.transaction(async (tx) => {
      // Heard from the moment no reading of events is under way (see `holdEventReading`).
      await holdEventReading(tx);
      const now = this.clock.now();
      await tx
        .update(installedPlugins)
        .set({
          enabled: true,
          switchedBy: signedIn.user.id,
          switchedAt: now,
          ...(newScopes.length > 0
            ? { approvedScopes, approvedBy: signedIn.user.id, approvedAt: now }
            : {}),
        })
        .where(eq(installedPlugins.id, installedPluginId));
      await this.recorder.record(tx, signedIn, {
        activity: 'plugin.enabled',
        subject: { kind: 'plugin', id: name, name: displayName },
        details: { version, approvedScopes },
        event: { approvedScopes },
      });
    });
  }

  /**
   * Approves the new scopes plugin `name` asks for in the caller's organization ("Needs approval",
   * ADR 0073): a version asking for more keeps running on its old approval until then.
   * `approvedScopes` must hold every scope it asks for that isn't approved yet, and nothing it
   * doesn't ask for (`422 plugin_scopes_not_approved`); they take effect at once, saved with who
   * approved them and when, with the `plugin.scopes_approved` entry and its `plugin.updated` event.
   * Runs no hook, whether the plugin is on or off. With nothing new to approve,
   * `409 plugin_nothing_to_approve`; a held-off plugin is refused as on turning on.
   */
  async approveScopes(
    signedIn: SignedInContext,
    name: string,
    input: ApprovePluginScopesInput,
  ): Promise<void> {
    const readable = await this.plugins.readable(name);
    if (readable) this.fitting(readable, 'approved');
    const { organizationId } = signedIn.membership;
    await this.changing(organizationId, name, async () => {
      const saved = await this.savedSwitch(organizationId, name, readable);
      if (!readable) {
        throw await this.folderUnread(organizationId, name, 'nothing can be approved for it');
      }
      const { version, displayName } = readable.manifest;
      const scopesAdded = this.newlyApproved(
        readable,
        saved.approvedScopes,
        input.approvedScopes,
        false,
      );
      if (scopesAdded.length === 0) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'plugin_nothing_to_approve',
          `Every scope ${displayName} asks for is approved already.`,
        );
      }
      const approvedScopes = scopes.filter(
        (scope) => saved.approvedScopes.includes(scope) || scopesAdded.includes(scope),
      );
      await this.database.db.transaction(async (tx) => {
        await holdEventReading(tx);
        await tx
          .update(installedPlugins)
          .set({ approvedScopes, approvedBy: signedIn.user.id, approvedAt: this.clock.now() })
          .where(eq(installedPlugins.id, saved.id));
        await this.recorder.record(tx, signedIn, {
          activity: 'plugin.scopes_approved',
          subject: { kind: 'plugin', id: name, name: displayName },
          details: { version, scopesAdded, approvedScopes },
          event: {
            changes: { approvedScopes: { from: saved.approvedScopes, to: approvedScopes } },
          },
        });
      });
    });
  }

  /**
   * Turns plugin `name` off in the caller's organization, which always works (ADR 0077): the
   * switch goes off with the `plugin.disabled` entry and event, every event still waiting for it
   * there is dropped (ADR 0067), every waiting or running job run there stops for good as
   * "Plugin turned off", its item in progress cut off (ADR 0079), and its `onDisable` runs as
   * clean-up. A clean-up step that fails, times out or can't run is answered as a warning, which
   * the entry notes too. The clean-up runs inside the transaction so that its entry can say how it
   * went: the plugin counts as off as soon as the switch is saved. A held-off plugin (doesn't fit,
   * folder missing or unreadable, needs settings) runs no clean-up at all, which its entry notes.
   *
   * While plugins running in the organization need it, directly or down a chain (ADR 0112), it is
   * refused, naming every one (`409 plugin_is_needed`), unless `holdOffDependents` is sent: then,
   * in the same transaction, each of them is held off at once, as any held-off plugin: its tokens
   * end and its waiting events are dropped, its job runs wait, and no hook of it runs. Its switch
   * stays on, so it comes back by itself; only this entry and event name them.
   */
  async disable(
    signedIn: SignedInContext,
    name: string,
    { holdOffDependents = false }: NonNullable<DisablePluginInput> = {},
  ): Promise<{ warning: string | null }> {
    const readable = await this.plugins.readable(name);
    const { organizationId } = signedIn.membership;
    return this.changing(organizationId, name, async () => {
      const saved = await this.savedSwitch(organizationId, name, readable);
      const { version } = saved;
      const displayName = await this.displayNameOf(organizationId, name, readable);
      // A held-off plugin ("Needs settings" too) runs no hook.
      const standing = await this.plugins.running.of(this.database.db, saved);
      const runnable = standing.heldOff ? undefined : standing.plugin;
      if (!saved.enabled) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'plugin_already_disabled',
          `${displayName} is off already.`,
        );
      }
      const dependents = await this.plugins.runningDependents(organizationId, name);
      if (dependents.length > 0 && !holdOffDependents) throw isNeeded(displayName, dependents);
      const heldOffDependents = dependents.map((each) => ({
        name: each.name,
        displayName: each.displayName,
      }));
      return this.database.db.transaction(async (tx) => {
        const now = this.clock.now();
        await tx
          .update(installedPlugins)
          .set({ enabled: false, switchedBy: signedIn.user.id, switchedAt: now })
          .where(eq(installedPlugins.id, saved.id));
        await this.pluginTokens.end(tx, [saved.id, ...dependents.map(({ id }) => id)]);
        // Its job runs stop for good before the clean-up runs (ADR 0079); the entry covers them.
        await stopJobRuns(
          tx,
          eq(pluginJobRuns.installedPluginId, saved.id),
          { why: 'plugin_off', by: null },
          now,
        );
        const problem = runnable && whyNot(await this.ask(runnable, 'onDisable', organizationId));
        // Only now, however long the clean-up took, so the worker's reader never waited on it: the
        // marks it made meanwhile (it still saw the plugin on) are dropped with the rest, and the
        // next reading sees the plugin off.
        await holdEventReading(tx);
        for (const each of [name, ...dependents.map((dependent) => dependent.name)]) {
          await dropPluginMarks(tx, organizationId, each, now);
        }
        const cleanUp = !runnable
          ? { cleanUpFailed: false, heldOff: true }
          : problem === undefined
            ? { cleanUpFailed: false }
            : { cleanUpFailed: true, cleanUpProblem: problem };
        await this.recorder.record(tx, signedIn, {
          activity: 'plugin.disabled',
          subject: { kind: 'plugin', id: name, name: displayName },
          details: {
            version,
            ...cleanUp,
            ...(heldOffDependents.length > 0 ? { heldOffDependents } : {}),
          },
          event: { heldOffDependents: dependents.map((dependent) => dependent.name) },
        });
        return {
          warning:
            problem === undefined
              ? null
              : `Turned off, but the plugin’s clean-up step failed: ${problem}`,
        };
      });
    });
  }

  /**
   * Uninstalls plugin `name` from the caller's organization (ADR 0077), which runs no hook: the
   * installed plugin (and so its approval) is deleted with its `plugin.uninstalled` entry and
   * event, so installing it again starts fresh. A plugin that is on is refused
   * (`409 plugin_enabled`); a held-off one that is off is uninstalled all the same, even with its
   * folder gone. Its own data is kept or deleted as `choice` asks (ADR 0082), which its entry and
   * event record as `data`.
   */
  async uninstall(signedIn: SignedInContext, name: string, choice: DataChoice): Promise<void> {
    const readable = await this.plugins.readable(name);
    const { organizationId } = signedIn.membership;
    await this.changing(organizationId, name, async () => {
      const saved = await this.savedSwitch(organizationId, name, readable);
      const { version } = saved;
      const displayName = await this.displayNameOf(organizationId, name, readable);
      if (saved.enabled) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'plugin_enabled',
          `${displayName} is on. Turn it off before uninstalling it.`,
        );
      }
      const dependents = await this.plugins.neededBy(organizationId, name);
      if (dependents.length > 0) throw hasDependents(displayName, dependents);
      await this.pluginData.uninstalling(organizationId, name, choice, (data, deleteRows) =>
        this.database.db.transaction(async (tx) => {
          await tx.delete(installedPlugins).where(eq(installedPlugins.id, saved.id));
          await dropPluginMarks(tx, organizationId, name, this.clock.now());
          // Deleting the row deletes its tokens, job runs and saved settings with it, writing no
          // settings entry.
          await this.recorder.record(tx, signedIn, {
            activity: 'plugin.uninstalled',
            subject: { kind: 'plugin', id: name, name: displayName },
            details: { version, data },
            event: { data },
          });
          await deleteRows();
        }),
      );
    });
  }

  /**
   * The `409 plugin_held_off` of plugin `name` in `organizationId`, whose folder is missing or can't
   * be read or whose data holds it off, so `cantBe` (such as "it can’t be turned on").
   */
  private async folderUnread(
    organizationId: string,
    name: string,
    cantBe: string,
  ): Promise<ProblemException> {
    const displayName = await this.displayNameOf(organizationId, name, undefined);
    return new ProblemException(
      HttpStatus.CONFLICT,
      'plugin_held_off',
      this.plugins.heldOffDetail(name, displayName, cantBe),
    );
  }

  /** `plugin` if it fits this PaperStack, else `409 plugin_doesnt_fit`. */
  private fitting(plugin: FoundPlugin, step: string): FoundPlugin {
    if (!plugin.fit.fits) {
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'plugin_doesnt_fit',
        misfitLine(plugin.manifest.displayName, plugin.fit, `it can’t be ${step}`),
      );
    }
    return plugin;
  }

  /**
   * The saved version, switch and approval of plugin `name` in `organizationId` (whose folder
   * holds `readable`, if it can be read). A plugin that isn't installed is `409
   * plugin_not_installed`, or `404 plugin_not_found` when its folder can't be read either.
   */
  private async savedSwitch(
    organizationId: string,
    name: string,
    readable: FoundPlugin | undefined,
  ): Promise<SavedRow> {
    const saved = await this.plugins.saved(organizationId, name);
    if (!saved) {
      if (!readable) throw notFound();
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'plugin_not_installed',
        `${readable.manifest.displayName} isn’t installed.`,
      );
    }
    return saved;
  }

  /** Plugin `name`'s display name: its manifest's, else the last one its entries name. */
  private async displayNameOf(
    organizationId: string,
    name: string,
    readable: FoundPlugin | undefined,
  ): Promise<string> {
    return readable?.manifest.displayName ?? this.plugins.lastDisplayName(organizationId, name);
  }

  /**
   * The scopes `approving` approves anew: every scope `plugin` asks for that isn't `approved`
   * already must be in it, all at once, and nothing it doesn't ask for may be
   * (`422 plugin_scopes_not_approved`, its sentence about turning it on when `turningOn`).
   */
  private newlyApproved(
    plugin: FoundPlugin,
    approved: Scope[],
    approving: Scope[],
    turningOn: boolean,
  ): Scope[] {
    const { displayName, scopes: asked } = plugin.manifest;
    const notAsked = approving.filter((scope) => !asked.includes(scope));
    if (notAsked.length > 0) {
      throw new ProblemException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'plugin_scopes_not_approved',
        `${displayName} doesn’t ask for ${notAsked.join(', ')}.`,
      );
    }
    const newScopes = asked.filter((scope) => !approved.includes(scope));
    const missing = newScopes.filter((scope) => !approving.includes(scope));
    if (missing.length > 0) {
      throw new ProblemException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'plugin_scopes_not_approved',
        `${turningOn ? `Turning ${displayName} on` : displayName} needs the approval of ${missing.join(', ')}.`,
      );
    }
    return newScopes;
  }

  /** Runs `change` holding plugin `name`'s change lock in `organizationId` (`changingPlugin`). */
  private changing<Result>(
    organizationId: string,
    name: string,
    change: () => Promise<Result>,
  ): Promise<Result> {
    return changingPlugin(this.database, organizationId, name, change);
  }

  /** Asks the worker to run `hook` of `plugin` for `organizationId`, and answers how it went. */
  private ask(plugin: FoundPlugin, hook: HookName, organizationId: string): Promise<HookAnswer> {
    const { name, version } = plugin.manifest;
    return this.hooks.ask({ plugin: name, version, hook, organizationId });
  }

  /** Runs `hook` of `plugin` in the worker; a failing, timed-out or unanswered one is refused. */
  private async runHook(plugin: FoundPlugin, hook: HookName, organizationId: string) {
    const { displayName } = plugin.manifest;
    const answer = await this.ask(plugin, hook, organizationId);
    if (answer.ok) return;
    const step = `${displayName}’s ${stepNames[hook]}`;
    switch (answer.why) {
      case 'failed':
        throw new ProblemException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'plugin_step_failed',
          `${step} failed: ${answer.reason}`,
        );
      case 'timed_out':
        throw new ProblemException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'plugin_step_timed_out',
          `${step} was stopped: ${answer.reason}`,
        );
      case 'worker_down':
        throw new ProblemException(
          HttpStatus.SERVICE_UNAVAILABLE,
          'plugin_worker_down',
          `The worker isn’t answering, so ${step} can’t run. Try again once it is running.`,
        );
    }
  }
}

/** Why a hook didn't go well, in one sentence; nothing when it did. */
function whyNot(answer: HookAnswer): string | undefined {
  if (answer.ok) return undefined;
  return answer.why === 'worker_down' ? 'The worker isn’t answering.' : answer.reason;
}
