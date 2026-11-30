import { HttpStatus } from '@nestjs/common';
import { type PluginSetting } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { hasDefault, isRequired, runValueOf } from '@octabyte-io/paperstack-plugin-sdk/core';
import { ProblemException } from '../api-pattern/problem.js';
import type { Queryable } from '../database/database.js';
import type { Secrets } from '../secrets/secrets.js';
import { savedValuesOf } from './plugin-run-settings.js';
import { type SavedSecret, savedSecretsOf, type SecretsOwner } from './plugin-secret-rows.js';

// "Needs settings" (ADR 0077): worked out, never saved. A plugin with a required setting that is
// empty can't be turned on, and one that is on is held off while it is: it hears no events, runs
// no jobs and no hooks, and comes back by itself once the value is saved.

/** A required setting that is empty: its key and its label of the moment. */
export interface MissingSetting {
  key: string;
  label: string;
}

/**
 * Whether any of `settings` can be empty while required, so that it is worth looking: one with no
 * default, or a multi_select list, which a saved empty list leaves empty whatever its default.
 */
const canMiss = (settings: readonly PluginSetting[]) =>
  settings.some(
    (setting) => isRequired(setting) && (!hasDefault(setting) || setting.type === 'multi_select'),
  );

/**
 * The required settings among `settings` that are empty, in the list's order: a plain one a run
 * would get no value for from what `saved` holds (nothing saved and no default, or a multi_select list
 * left with nothing ticked), a secret not `set` in `secrets` (one that can't be unlocked counts as
 * empty).
 */
export function missingRequired(
  settings: readonly PluginSetting[],
  saved: ReadonlyMap<string, unknown>,
  secrets: ReadonlyMap<string, Pick<SavedSecret, 'state'>>,
): MissingSetting[] {
  return settings
    .filter((setting) => {
      if (!isRequired(setting)) return false;
      return setting.type === 'secret'
        ? secrets.get(setting.key)?.state !== 'set'
        : runValueOf(setting, saved.get(setting.key)) === undefined;
    })
    .map(({ key, label }) => ({ key, label }));
}

/** The required settings among `settings` that are empty for installed plugin `owner`. */
export async function missingSettingsOf(
  db: Queryable,
  secrets: Secrets,
  owner: SecretsOwner,
  settings: readonly PluginSetting[] | undefined,
): Promise<MissingSetting[]> {
  if (!settings || !canMiss(settings)) return [];
  const saved = await savedValuesOf(db, owner.id);
  return missingRequired(settings, saved, await savedSecretsOf(db, secrets, owner));
}

/** `missing` labels as words: "API key", "Signature and API key", "A, B and C". */
function listed(missing: readonly MissingSetting[]): string {
  const labels = missing.map(({ label }) => label);
  const last = labels.pop();
  return labels.length === 0 ? (last ?? '') : `${labels.join(', ')} and ${last ?? ''}`;
}

/** `409 plugin_needs_settings` naming each of `missing`, such as "Fill in API key first." */
export function needsSettings(missing: readonly MissingSetting[]): ProblemException {
  return new ProblemException(
    HttpStatus.CONFLICT,
    'plugin_needs_settings',
    `Fill in ${listed(missing)} first.`,
    { members: { settings: missing.map(({ key }) => key) } },
  );
}
