import { callApi } from './folder-access.js';
import type { startUploadHarness } from './upload-harness.js';

// Shared steps of the plugin UI tests (`plugin-ui`, UI files, frame pages): plugins are saved
// straight in the database, as an install would, so no worker runs; a restart reads the plugins
// folder again and moves the api to a new port.

export type UIHarness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Each harness's api address now: a restart moves it to a new port. */
const addresses = new WeakMap<UIHarness, string>();

/** The address of `harness`'s api now. */
export const urlOf = (harness: UIHarness): string => addresses.get(harness) ?? harness.url;

/** Restarts the harness's api, so it reads the plugins folder again. */
export async function restart(harness: UIHarness): Promise<void> {
  addresses.set(harness, (await harness.restartApi()).url);
}

/** Saves plugin `name` installed in the harness owner's organization, on or off. */
export const install = (harness: UIHarness, name: string, enabled = true) =>
  harness.sql(
    `insert into installed_plugins (organization_id, name, version, enabled, installed_by, switched_by, switched_at)
     values ($1, $2, '1.0.0', $3, $4, $4, now())
     on conflict (organization_id, name) do update set enabled = $3`,
    [harness.owner.organizationId, name, enabled, harness.owner.userId],
  );

/** One plugin's entry in `plugin-ui`, with the addresses the tests follow. */
export interface UIEntry {
  name: string;
  file: string | null;
  css: string | null;
  frame: string | null;
  sections: { key: string }[];
}

/** The `plugin-ui` entry of plugin `name`, as the owner gets it, if listed. */
export async function uiEntry(harness: UIHarness, name: string): Promise<UIEntry | undefined> {
  const answer = await callApi(urlOf(harness), harness.cookie, 'GET', '/api/v1/plugin-ui');
  const { plugins } = JSON.parse(answer.text) as { plugins: UIEntry[] };
  return plugins.find((plugin) => plugin.name === name);
}
