import { and, eq } from 'drizzle-orm';
import type { Queryable, Transaction } from '../database/database.js';
import { installedPlugins, pluginSecrets, users } from '../database/schema/index.js';
import type { SecretSetter } from './plugin-settings.schemas.js';
import { type SecretPlace, type Secrets, type Unreadable, unreadable } from '../secrets/secrets.js';
import { refOf } from './plugins.service.js';

// The saved secrets of one installed plugin (ADR 0060): stored only locked, each bound to its
// organization, the plugin's manifest name and its key, and read back only as whether it is set.

/** An installed plugin whose secrets are read or saved: its row, organization and fixed name. */
export interface SecretsOwner {
  id: string;
  organizationId: string;
  name: string;
}

/** What a read tells of one saved secret: never its value. */
export interface SavedSecret {
  state: 'set' | 'unreadable';
  setAt: string;
  setBy: SecretSetter;
}

/** How a save changed one secret, as its audit entry says: never any part of the secret. */
export type SecretChange = 'set' | 'replaced' | 'cleared';

/**
 * How one setting changed, as a `plugin.settings_changed` entry tells it: a plain value from what
 * was saved to what is now (`null` for the default), a secret only how it changed.
 */
export type SettingChange =
  { label: string; from: unknown; to: unknown } | { label: string; change: SecretChange };

/** Installed plugin `name` in `organizationId` as the owner of its settings, if it is installed there. */
export async function installedPluginOf(
  db: Queryable,
  organizationId: string,
  name: string,
): Promise<SecretsOwner | undefined> {
  const [installed] = await db
    .select({ id: installedPlugins.id })
    .from(installedPlugins)
    .where(
      and(eq(installedPlugins.organizationId, organizationId), eq(installedPlugins.name, name)),
    );
  return installed && { id: installed.id, organizationId, name };
}

const placeOf = (owner: SecretsOwner, key: string): SecretPlace => ({
  organizationId: owner.organizationId,
  plugin: owner.name,
  key,
});

/**
 * The secrets saved for `owner`, by key: `set` when its stored value opens for its place under
 * the current or a previous key, else `unreadable` (moved, changed or under an unknown key).
 * Each value is unlocked only to tell that, and is dropped at once.
 */
export async function savedSecretsOf(
  db: Queryable,
  secrets: Secrets,
  owner: SecretsOwner,
): Promise<Map<string, SavedSecret>> {
  const rows = await db
    .select({
      key: pluginSecrets.key,
      value: pluginSecrets.value,
      setAt: pluginSecrets.setAt,
      setBy: { ...refOf(users), email: users.email },
    })
    .from(pluginSecrets)
    // `refOf` reads the organization from the install row, to tell whether the setter left it.
    .innerJoin(installedPlugins, eq(installedPlugins.id, pluginSecrets.installedPluginId))
    .innerJoin(users, eq(users.id, pluginSecrets.setBy))
    .where(eq(pluginSecrets.installedPluginId, owner.id));
  return new Map(
    rows.map(({ key, value, setAt, setBy }) => [
      key,
      {
        state: secrets.unlock(value, placeOf(owner, key)) === unreadable ? 'unreadable' : 'set',
        setAt: setAt.toISOString(),
        setBy: {
          id: setBy.id,
          name: setBy.name,
          email: setBy.email,
          deactivated: setBy.deactivated,
        },
      },
    ]),
  );
}

/**
 * The secrets saved for `owner`, unlocked, by key: the value, or `unreadable` when its stored
 * value doesn't open for its place under the current or a previous key. Only the worker asks for
 * these, right before a run of that plugin in that organization (ADR 0060).
 */
export async function unlockedSecretsOf(
  db: Queryable,
  secrets: Secrets,
  owner: SecretsOwner,
): Promise<Map<string, string | Unreadable>> {
  const rows = await db
    .select({ key: pluginSecrets.key, value: pluginSecrets.value })
    .from(pluginSecrets)
    .where(eq(pluginSecrets.installedPluginId, owner.id));
  return new Map(rows.map(({ key, value }) => [key, secrets.unlock(value, placeOf(owner, key))]));
}

/**
 * Saves secret `key` of `owner` in `tx`: a string is locked for its place and replaces what was
 * saved, as set by `userId` at `now`; `null` clears it. The old value is never unlocked to compare,
 * so a sent secret always counts as a change. Answers the change, or nothing when `null` cleared
 * a secret that wasn't saved.
 */
export async function saveSecret(
  tx: Transaction,
  secrets: Secrets,
  owner: SecretsOwner,
  key: string,
  value: string | null,
  by: { userId: string; now: Date },
): Promise<SecretChange | undefined> {
  const row = and(eq(pluginSecrets.installedPluginId, owner.id), eq(pluginSecrets.key, key));
  if (value === null) {
    const deleted = await tx.delete(pluginSecrets).where(row).returning({ id: pluginSecrets.id });
    return deleted.length > 0 ? 'cleared' : undefined;
  }
  const [saved] = await tx.select({ id: pluginSecrets.id }).from(pluginSecrets).where(row);
  const locked = {
    value: secrets.lock(value, placeOf(owner, key)),
    setBy: by.userId,
    setAt: by.now,
  };
  await tx
    .insert(pluginSecrets)
    .values({ installedPluginId: owner.id, key, ...locked })
    .onConflictDoUpdate({
      target: [pluginSecrets.installedPluginId, pluginSecrets.key],
      set: locked,
    });
  return saved ? 'replaced' : 'set';
}
