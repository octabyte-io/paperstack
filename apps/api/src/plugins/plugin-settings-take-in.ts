import { type PluginSetting } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { keepsSavedValue } from '@octabyte-io/paperstack-plugin-sdk/core';
import { and, eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';
import { pluginSecrets, pluginSettings } from '../database/schema/index.js';
import type { SettingChange } from './plugin-secret-rows.js';
import { savedValuesOf } from './plugin-run-settings.js';

/** Whether `value`, saved for a plain setting, is kept now that `setting` is what it is. */
const stillFits = (setting: PluginSetting | undefined, value: unknown) =>
  setting !== undefined && setting.type !== 'secret' && keepsSavedValue(setting, value);

/**
 * Takes a new version's settings list `settings` in for installed plugin `installedPluginId`, in
 * `tx` (ADR 0077): a saved value is kept only where it still fits (a multi_select list is kept with
 * items no longer among the options, which a run leaves out, ADR 0113), so a value of a removed
 * setting, one that no longer passes its setting's kind and limits, and any value of a setting
 * changed to or from `secret` are deleted for good. An added setting has nothing saved, and an
 * untouched one takes the new default by itself, since defaults are never saved. Answers what was
 * dropped, by key (a plain value to `null`, a secret `cleared`), labelled as the new version
 * labels it (a removed setting by its key, as its old label is no longer known).
 */
export async function takeInSettings(
  tx: Transaction,
  installedPluginId: string,
  settings: readonly PluginSetting[],
): Promise<Record<string, SettingChange>> {
  const byKey = new Map(settings.map((setting) => [setting.key, setting]));
  const labelOf = (key: string) => byKey.get(key)?.label ?? key;
  const dropped: Record<string, SettingChange> = {};

  const saved = await savedValuesOf(tx, installedPluginId);
  const plainGone = [...saved].filter(([key, value]) => !stillFits(byKey.get(key), value));
  for (const [key, from] of plainGone) dropped[key] = { label: labelOf(key), from, to: null };
  if (plainGone.length > 0) {
    await tx.delete(pluginSettings).where(
      and(
        eq(pluginSettings.installedPluginId, installedPluginId),
        inArray(
          pluginSettings.key,
          plainGone.map(([key]) => key),
        ),
      ),
    );
  }

  // A secret is never unlocked here: it stays only while its setting is still a secret.
  const secrets = await tx
    .select({ key: pluginSecrets.key })
    .from(pluginSecrets)
    .where(eq(pluginSecrets.installedPluginId, installedPluginId));
  const secretsGone = secrets
    .map(({ key }) => key)
    .filter((key) => byKey.get(key)?.type !== 'secret');
  for (const key of secretsGone) dropped[key] = { label: labelOf(key), change: 'cleared' };
  if (secretsGone.length > 0) {
    await tx
      .delete(pluginSecrets)
      .where(
        and(
          eq(pluginSecrets.installedPluginId, installedPluginId),
          inArray(pluginSecrets.key, secretsGone),
        ),
      );
  }
  return dropped;
}
