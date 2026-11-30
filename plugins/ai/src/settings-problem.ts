// The organization's last settings problem, for the Connection box's "Last problem" line: set by
// every "fix the settings" failure of a run (each document still tries again on its own: there is
// no global stop), cleared by any later request the provider answers (a run or "Test connection").
// Plugins hear no event when their settings are saved, so a problem counts only while the
// connection settings are the ones it happened under, compared by a one-way hash of them: saving
// other settings hides it at once. Only a fixed code, the model and the time are kept, never the
// provider's own words.
import { createHash } from 'node:crypto';

import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

import { settingsProblems } from './data/settings-problems.js';
import type { ProviderProblem } from './provider-error.js';
import type { AiSettings } from './setup.js';

/** A settings problem still current under the saved settings. */
export interface SettingsProblem {
  readonly problem: ProviderProblem;
  readonly model: string;
  readonly happenedAt: Date;
}

/**
 * A one-way hash of the connection `settings` make: the provider, the address (OpenAI's own one
 * whatever the setting holds), the model and the key.
 */
function fingerprintOf({ provider, address, model, apiKey }: AiSettings): string {
  const connection = [provider, provider === 'openai' ? null : address, model, apiKey ?? null];
  return createHash('sha256').update(JSON.stringify(connection)).digest('hex');
}

/** Keeps `problem`, met just now under `settings`, as the organization's last settings problem. */
export async function keepSettingsProblem(
  ctx: HandlerContext,
  problem: ProviderProblem,
  settings: AiSettings,
): Promise<void> {
  const row = {
    problem,
    model: settings.model,
    happenedAt: new Date(),
    fingerprint: fingerprintOf(settings),
  };
  await ctx.db
    .insert(settingsProblems)
    .values(row)
    .onConflictDoUpdate({ target: settingsProblems.organizationId, set: row });
}

/** Forgets the last settings problem: the provider just answered. */
export async function clearSettingsProblem(ctx: HandlerContext): Promise<void> {
  await ctx.db.delete(settingsProblems);
}

/**
 * The last settings problem, while `settings` are still the ones it happened under: for the
 * Connection box, and for asking whether a key or credit problem is still current under unchanged
 * settings (a document asked for now would fail the same way, so a list item may skip its request).
 */
export async function currentSettingsProblemOf(
  ctx: HandlerContext,
  settings: AiSettings,
): Promise<SettingsProblem | undefined> {
  const [row] = await ctx.db.select().from(settingsProblems);
  if (row === undefined || row.fingerprint !== fingerprintOf(settings)) return undefined;
  return { problem: row.problem, model: row.model, happenedAt: row.happenedAt };
}
