import { checkSettingsSave, isRequired, misfitLine } from '@octabyte-io/paperstack-plugin-sdk/core';
import { isDeepStrictEqual } from 'node:util';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { PluginSetting } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { and, eq } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { installedPlugins, pluginSettings } from '../database/schema/index.js';
import { holdEventReading } from '../events/event-reading.js';
import { Secrets } from '../secrets/secrets.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { PluginCatalogue } from './plugin-catalogue.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { carryOnRuns } from './plugin-job-starts.js';
import {
  installedPluginOf,
  type SavedSecret,
  saveSecret,
  savedSecretsOf,
  type SecretsOwner,
  type SettingChange,
} from './plugin-secret-rows.js';
import { missingRequired } from './plugin-required-settings.js';
import { savedValuesOf } from './plugin-run-settings.js';
import type { PluginSettingValue, PluginSettings } from './plugin-settings.schemas.js';
import { notFound, PluginsService } from './plugins.service.js';

/** A plain setting: any kind but `secret`, whose values are never kept in plain text. */
type PlainSetting = Exclude<PluginSetting, { type: 'secret' }>;

/** A secret as a read answers it: whether it is set, never its value. */
function secretAnswerOf(
  setting: Extract<PluginSetting, { type: 'secret' }>,
  saved: SavedSecret | undefined,
): PluginSettingValue {
  return {
    key: setting.key,
    type: 'secret',
    label: setting.label,
    help: setting.help ?? null,
    required: isRequired(setting),
    state: saved?.state ?? 'notSet',
    setAt: saved?.setAt ?? null,
    setBy: saved?.setBy ?? null,
  };
}

/** `setting` as a read answers it, with `value` saved for it (or `null`). */
function answerOf(setting: PlainSetting, value: unknown): PluginSettingValue {
  const shared = {
    key: setting.key,
    label: setting.label,
    help: setting.help ?? null,
    required: isRequired(setting),
  };
  switch (setting.type) {
    case 'text':
      return {
        ...shared,
        type: 'text',
        default: setting.default ?? null,
        minLength: setting.minLength ?? null,
        maxLength: setting.maxLength ?? null,
        pattern: setting.pattern ?? null,
        patternMessage: setting.patternMessage ?? null,
        multiline: setting.multiline ?? false,
        value: typeof value === 'string' ? value : null,
      };
    case 'number':
      return {
        ...shared,
        type: 'number',
        default: setting.default ?? null,
        min: setting.min ?? null,
        max: setting.max ?? null,
        integer: setting.integer ?? false,
        value: typeof value === 'number' ? value : null,
      };
    case 'toggle':
      return {
        ...shared,
        type: 'toggle',
        default: setting.default ?? false,
        value: typeof value === 'boolean' ? value : null,
      };
    case 'select':
      return {
        ...shared,
        type: 'select',
        default: setting.default ?? null,
        options: setting.options.map((option) => ({ ...option })),
        value: typeof value === 'string' ? value : null,
      };
    case 'multi_select':
      return {
        ...shared,
        type: 'multi_select',
        default: setting.default ? [...setting.default] : null,
        max: setting.max ?? null,
        options: setting.options.map((option) => ({ ...option })),
        value: Array.isArray(value) ? value.map(String) : null,
      };
  }
}

/**
 * Every problem a save of `values` has against `settings`, each as `settings.<key>` with a message
 * naming the setting by its label, in the list's order: values that don't fit, keys that aren't a
 * setting, and required settings it would leave empty (that have no default to fall back to).
 * Answers the values to save when there are none.
 */
function checked(
  settings: readonly PluginSetting[],
  values: Record<string, unknown>,
): Record<string, unknown> {
  const check = checkSettingsSave(settings, values);
  if (!check.ok) {
    throw validationFailed(
      check.problems.map(({ key, message }) => ({ field: `settings.${key}`, message })),
    );
  }
  return check.values;
}

/**
 * The plugin settings an Owner or Admin reads and saves for a plugin installed in their
 * organization (ADR 0069): only values someone saved are kept, never defaults, each with its
 * installed plugin.
 */
@Injectable()
export class PluginSettingsService {
  constructor(
    private readonly database: Database,
    private readonly catalogue: PluginCatalogue,
    private readonly plugins: PluginsService,
    private readonly recorder: AuditRecorder,
    private readonly secrets: Secrets,
    private readonly clock: Clock,
    private readonly jobQueues: PluginJobQueues,
  ) {}

  /**
   * Plugin `name`'s settings in `organizationId`, as its manifest lists them, with what is saved
   * of each (of a secret, only whether it is set and can be read); `404 plugin_not_found` unless it is installed there. While its folder is
   * missing or can't be read there is no settings list to answer, so none is.
   */
  async read(organizationId: string, name: string): Promise<PluginSettings> {
    const installed = await this.installed(organizationId, name);
    const saved = await savedValuesOf(this.database.db, installed.id);
    const secrets = await savedSecretsOf(this.database.db, this.secrets, installed);
    const settings = this.catalogue.find(name)?.manifest.settings ?? [];
    const answers = settings.map((setting) =>
      setting.type === 'secret'
        ? secretAnswerOf(setting, secrets.get(setting.key))
        : answerOf(setting, saved.get(setting.key) ?? null),
    );
    return {
      missingRequired: missingRequired(settings, saved, secrets).map(({ key }) => key),
      settings: answers,
    };
  }

  /**
   * Saves `values` for plugin `name` in the caller's organization, all or nothing: a value saves,
   * `null` (or empty text) clears it back to its default, and a key left out stays. A secret is
   * locked before it is stored, and `null` clears it. Records one `plugin.settings_changed` entry
   * naming each setting that changed, with its label and its stored value before and after
   * (`null` for the default), or for a secret only whether it was set, replaced or cleared (a sent
   * secret always counts); a save that changes nothing records nothing. A plugin whose folder is missing or can't be read (`409 plugin_held_off`) or that
   * doesn't fit (`409 plugin_doesnt_fit`) has no manifest to check a save against, so none is
   * taken; bad values are `400 validation_failed`, each under `settings.<key>`.
   */
  async save(
    signedIn: SignedInContext,
    name: string,
    values: Record<string, unknown>,
  ): Promise<PluginSettings> {
    const { organizationId } = signedIn.membership;
    const installed = await this.installed(organizationId, name);
    const plugin = await this.plugins.readable(name);
    if (!plugin) {
      const displayName = await this.plugins.lastDisplayName(organizationId, name);
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'plugin_held_off',
        this.plugins.heldOffDetail(name, displayName, 'its settings can’t be saved'),
      );
    }
    const { displayName, settings: list } = plugin.manifest;
    if (!plugin.fit.fits) {
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'plugin_doesnt_fit',
        misfitLine(displayName, plugin.fit, 'its settings can’t be saved'),
      );
    }
    const settings = list ?? [];
    const saving = checked(settings, values);
    await this.database.db.transaction(async (tx) => {
      // Saves of one plugin's settings take turns, so each entry's "before" is what it replaced.
      const [still] = await tx
        .select({ id: installedPlugins.id })
        .from(installedPlugins)
        .where(eq(installedPlugins.id, installed.id))
        .for('update');
      if (!still) throw notFound();
      // Whether it is held off as "Needs settings" may change here, which decides whether it hears
      // the events read next (see `holdEventReading`).
      await holdEventReading(tx);
      const saved = await savedValuesOf(tx, installed.id);
      const changes: Record<string, SettingChange> = {};
      const by = { userId: signedIn.user.id, now: this.clock.now() };
      for (const setting of settings) {
        if (!(setting.key in saving)) continue;
        if (setting.type === 'secret') {
          const to = saving[setting.key];
          const change = await saveSecret(
            tx,
            this.secrets,
            installed,
            setting.key,
            typeof to === 'string' ? to : null,
            by,
          );
          if (change) changes[setting.key] = { label: setting.label, change };
          continue;
        }
        const from = saved.get(setting.key) ?? null;
        const to = saving[setting.key] ?? null;
        if (isDeepStrictEqual(from, to)) continue;
        changes[setting.key] = { label: setting.label, from, to };
        const row = and(
          eq(pluginSettings.installedPluginId, installed.id),
          eq(pluginSettings.key, setting.key),
        );
        if (to === null) {
          await tx.delete(pluginSettings).where(row);
        } else {
          await tx
            .insert(pluginSettings)
            .values({ installedPluginId: installed.id, key: setting.key, value: to })
            .onConflictDoUpdate({
              target: [pluginSettings.installedPluginId, pluginSettings.key],
              set: { value: to },
            });
        }
      }
      if (Object.keys(changes).length === 0) return;
      await this.recorder.record(tx, signedIn, {
        activity: 'plugin.settings_changed',
        subject: { kind: 'plugin', id: name, name: displayName },
        details: changes,
      });
    });
    const answer = await this.read(organizationId, name);
    // Those that waited while it was held off as "Needs settings" carry on now, and so do those of
    // the plugins that need it, down the chain, held off meanwhile as "Needs <plugin>" (ADR 0112).
    if (answer.missingRequired.length === 0) {
      const dependents = await this.plugins.dependentsDown(organizationId, name);
      for (const each of [{ id: installed.id, name }, ...dependents]) {
        await carryOnRuns(this.database.db, this.jobQueues, each.id, each.name);
      }
    }
    return answer;
  }

  /** The installed plugin `name` in `organizationId`, or `404 plugin_not_found`. */
  private async installed(organizationId: string, name: string): Promise<SecretsOwner> {
    const installed = await installedPluginOf(this.database.db, organizationId, name);
    if (!installed) throw notFound();
    return installed;
  }
}
