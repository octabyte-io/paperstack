import {
  leakSignature,
  secretKeysOf,
  settingsCheckSettings,
  settingsReportCode,
  settingsReportPrefix,
} from '@paperstack/config/settings-check-plugin';
import { type TestPluginsFolder, testManifest } from './plugins-folder.js';
import type { RecordingLogger } from './recording-logger.js';

export { leakSignature };

/** What a plugin logged of its `ctx.settings` for one run. */
export interface SettingsReport {
  /** The hook (`onEnable`), event (`event <document id>`) or job item (`job <item>`) it ran for. */
  run: string;
  organizationId: string;
  /** Each key it holds, sorted. */
  keys: string[];
  /** Each plain value and its JavaScript type, by key. */
  plain: Record<string, { value: unknown; type: string }>;
  /** The SHA-256 of each secret (never the secret itself) and its JavaScript type, by key. */
  secrets: Record<string, { sha256: string; type: string }>;
  /** `JSON.stringify(ctx.settings)`. */
  json: string;
  /** `ctx.settings` as `console.log` prints it. */
  printed: string;
  frozen: boolean;
}

/**
 * Adds test plugin `name` to `folder`, with `manifest` fields (its `settings`, `events` and `jobs`
 * among them), whose code logs its settings on every hook, event and job item it runs (see
 * {@link reportsOf}).
 */
export function addSettingsReporter(
  folder: TestPluginsFolder,
  name: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const manifest = testManifest(name, fields);
  const listed = (field: unknown) => (Array.isArray(field) ? (field as unknown[]) : []);
  return folder.add(name, {
    manifest,
    code: settingsReportCode(
      secretKeysOf(manifest.settings),
      listed(manifest.events).map(String),
      listed(manifest.jobs).map((job) => (job as { key: string }).key),
    ),
  });
}

/**
 * Adds the test-only "settings check" plugin (`settings-check`, display name "Settings check") to
 * `folder` as subfolder `settings-check`, with `fields` replacing or adding manifest fields. Its
 * code logs its settings each time it runs (see {@link reportsOf}), and leaks its secrets when its
 * signature is {@link leakSignature}, to prove they are scrubbed. Only the api's tests and the smoke
 * stack (scripts/smoke-plugins.ts, where the browser tests run) load it, never the shipped plugins
 * folder.
 */
export function addSettingsCheck(
  folder: TestPluginsFolder,
  fields: Record<string, unknown> = {},
): Promise<void> {
  return addSettingsReporter(folder, 'settings-check', {
    displayName: 'Settings check',
    settings: settingsCheckSettings,
    ...fields,
  });
}

/** Every settings report plugin `name` logged in `logger`, oldest first. */
export function reportsOf(logger: RecordingLogger, name = 'settings-check'): SettingsReport[] {
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(settingsReportPrefix))
    .map(({ message }) => JSON.parse(message.slice(settingsReportPrefix.length)) as SettingsReport);
}

/** The settings of the settings check plugin, read through the api at `url` as `cookie`. */
export async function settingsOf(
  url: string,
  cookie: string,
  headers: Record<string, string> = {},
) {
  const response = await fetch(`${url}/api/v1/plugins/settings-check/settings`, {
    headers: { cookie, ...headers },
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** Saves `settings` for the settings check plugin through the api at `url` as `cookie`. */
export async function saveSettings(
  url: string,
  cookie: string,
  settings: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const response = await fetch(`${url}/api/v1/plugins/settings-check/settings`, {
    method: 'PATCH',
    headers: { cookie, 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ settings }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** Each plain setting's saved value in a read's answer, by key. */
export function valuesOf(answer: Record<string, unknown>): Record<string, unknown> {
  const settings = answer.settings as { key: string; type: string; value: unknown }[];
  return Object.fromEntries(
    settings.filter(({ type }) => type !== 'secret').map(({ key, value }) => [key, value]),
  );
}

/** Each secret's state in a read's answer, with who set it and when, by key. */
export function secretsOf(answer: Record<string, unknown>): Record<string, unknown> {
  const settings = answer.settings as {
    key: string;
    type: string;
    state: unknown;
    setAt: unknown;
    setBy: unknown;
  }[];
  return Object.fromEntries(
    settings
      .filter(({ type }) => type === 'secret')
      .map(({ key, state, setAt, setBy }) => [key, { state, setAt, setBy }]),
  );
}
