import { and, asc, eq, gt } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { installedPlugins, pluginSecrets } from '../database/schema/index.js';
import { type Secrets, unreadable } from '../secrets/secrets.js';

// Re-encrypting every plugin secret under the current secrets key (ADR 0060), so a retired key can be
// taken out of `SECRETS_PREVIOUS_KEYS`. It runs while the api is up, so it never holds more than
// one row at a time and never overwrites a value saved meanwhile.

/** What a re-encrypting run did, secret by secret. */
export interface Reencrypted {
  /** Opened under a previous key and locked again under the current one. */
  reencrypted: number;
  /** Already under the current key, so left as it was. */
  alreadyCurrent: number;
  /** Opened by no key here (changed, moved, or under an unknown key), so left as it was. */
  unreadable: number;
  /** Saved again or cleared while this ran, so left as the save made it. */
  changedMeanwhile: number;
}

/** Secrets read per batch, so a large install is re-encrypted in small steps. */
const batchSize = 100;

/**
 * Locks every plugin secret in `db` that a previous key opens again under the current key of
 * `secrets`, batch by batch. Each value is written back only if the row still holds what was read,
 * so a secret saved meanwhile keeps that save. Safe to run any number of times; writes no audit
 * entry, as the secrets themselves don't change.
 */
export async function reencryptSecrets(db: Queryable, secrets: Secrets): Promise<Reencrypted> {
  const done: Reencrypted = {
    reencrypted: 0,
    alreadyCurrent: 0,
    unreadable: 0,
    changedMeanwhile: 0,
  };
  let after: string | undefined;
  for (;;) {
    const batch = await db
      .select({
        id: pluginSecrets.id,
        key: pluginSecrets.key,
        value: pluginSecrets.value,
        organizationId: installedPlugins.organizationId,
        plugin: installedPlugins.name,
      })
      .from(pluginSecrets)
      .innerJoin(installedPlugins, eq(installedPlugins.id, pluginSecrets.installedPluginId))
      .where(after === undefined ? undefined : gt(pluginSecrets.id, after))
      .orderBy(asc(pluginSecrets.id))
      .limit(batchSize);
    for (const { id, key, value, organizationId, plugin } of batch) {
      if (secrets.isCurrent(value)) {
        done.alreadyCurrent += 1;
        continue;
      }
      const place = { organizationId, plugin, key };
      const opened = secrets.unlock(value, place);
      if (opened === unreadable) {
        done.unreadable += 1;
        continue;
      }
      const written = await db
        .update(pluginSecrets)
        .set({ value: secrets.lock(opened, place) })
        .where(and(eq(pluginSecrets.id, id), eq(pluginSecrets.value, value)))
        .returning({ id: pluginSecrets.id });
      if (written.length > 0) done.reencrypted += 1;
      else done.changedMeanwhile += 1;
    }
    after = batch.at(-1)?.id;
    if (batch.length < batchSize) return done;
  }
}
