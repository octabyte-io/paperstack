import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import { Secrets, SecretsKey } from '../secrets/secrets.js';
import { readApi as read } from './folder-access.js';
import { TestPluginsFolder } from './plugins-folder.js';
import { queryTestDatabase } from './postgres.js';
import { type PluginHad, type PluginStage, pluginStages } from './stage-plugin-fills.js';
import { type StartingPoint, type WalkPlugin, walkPlugins } from './starting-points.js';
import { testSecretsKey } from './test-api-env.js';
import { paperstackVersion } from '../version.js';

// The plugin part of the upgrade walk's "everything survives" check (ADR 0132): each plugin the
// fills installed is still installed, on or off as it was, with its settings, and none is held off
// ("Update failed"); through `/api/v1` as the Owner, and by SQL only for what the api never shows:
// its secret still unlocking under the same secrets key, and its own data rows.

/**
 * The secret setting the walk's copy of each plugin adds to its manifest, as none of them has one
 * of its own: the fills save a secret in it.
 */
const walkSecret = { key: 'walkKey', type: 'secret', label: 'Walk key' };

/**
 * A plugins folder holding the built plugins the walk installs, each under its walk name with
 * {@link walkSecret} added to its settings, as the latest api finds them after an upgrade. AI's
 * copy needs the walk's OCR in place of the official one.
 */
export async function walkPluginsFolder(): Promise<TestPluginsFolder> {
  const folder = TestPluginsFolder.make();
  await folder.addAutoTag(walkPlugins.autoTag.name);
  await folder.addOcr(walkPlugins.ocr.name);
  await folder.addAi(walkPlugins.ai.name);
  for (const { name } of Object.values(walkPlugins)) {
    const file = join(folder.path, name, 'manifest.json');
    const manifest = JSON.parse(await readFile(file, 'utf8')) as {
      settings: unknown[];
      requires?: Record<string, string>;
    };
    manifest.settings.push(walkSecret);
    const ocrNeeded = manifest.requires?.ocr;
    if (ocrNeeded) manifest.requires = { [walkPlugins.ocr.name]: ocrNeeded };
    await writeFile(file, JSON.stringify(manifest, null, 2));
  }
  return folder;
}

/** What the fills of `points` made of plugins, later stages replacing what earlier said of each. */
function pluginsUpTo(points: readonly StartingPoint[]) {
  const plugins = new Map<WalkPlugin, PluginHad>();
  /** Rows by table, as `<plugin schema>.<table>`. */
  const data = new Map<string, Record<string, string | null>[]>();
  const texts: NonNullable<PluginStage['pluginTexts']> = {};
  for (const point of points) {
    const stage = pluginStages[point.name];
    for (const plugin of stage?.plugins ?? []) plugins.set(plugin.plugin, plugin);
    for (const [plugin, tables] of Object.entries(stage?.pluginData ?? {})) {
      for (const [table, rows] of Object.entries(tables)) {
        const key = `${pluginSchema(plugin as WalkPlugin)}.${table}`;
        data.set(key, [...(data.get(key) ?? []), ...rows]);
      }
    }
    Object.assign(texts, stage?.pluginTexts);
  }
  return { plugins: [...plugins.values()], data, texts };
}

const pluginSchema = (plugin: WalkPlugin) =>
  `plugin_${walkPlugins[plugin].name.replaceAll('-', '_')}`;

interface ListedPlugin {
  name: string;
  state: string;
  problems: string[];
  installed: { version: string; enabled: boolean } | null;
}

interface ListedSetting {
  key: string;
  type: string;
  value?: unknown;
  state?: string;
}

/** The walk plugins' folders that are built into the image and versioned with PaperStack. */
const builtIn = new Set(['ocr', 'ai']);

/**
 * Checks that the latest api at `url` (signed in as the Owner with `cookie`), on the database at
 * `databaseUrl`, still has every plugin the fills of `points` installed as they left it.
 */
export async function expectPluginsSurvive(
  url: string,
  cookie: string,
  databaseUrl: string,
  points: readonly StartingPoint[],
): Promise<void> {
  const had = pluginsUpTo(points);
  const { plugins } = await read<{ plugins: ListedPlugin[] }>(url, cookie, '/api/v1/plugins');
  expect(
    plugins
      .filter(({ installed }) => installed !== null)
      .map(({ name, state, problems, installed }) => ({
        name,
        state,
        problems,
        version: installed?.version,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    'installed plugins',
  ).toEqual(
    had.plugins
      .map(({ plugin, version, enabled }) => ({
        name: walkPlugins[plugin].name,
        state: enabled ? 'enabled' : 'installed',
        problems: [],
        // A plugin built into the image (OCR, AI) is versioned with PaperStack, so it moves up with it.
        version: builtIn.has(walkPlugins[plugin].folder) ? paperstackVersion : version,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
  const secrets = new Secrets({ current: new SecretsKey(testSecretsKey), previous: [] });
  for (const each of had.plugins) {
    const { name } = walkPlugins[each.plugin];
    const { settings } = await read<{ settings: ListedSetting[] }>(
      url,
      cookie,
      `/api/v1/plugins/${name}/settings`,
    );
    const saved = Object.fromEntries(
      settings
        .filter(({ type, value }) => type !== 'secret' && value !== null)
        .map(({ key, value }) => [key, value]),
    );
    expect(saved, `${name}'s settings`).toEqual(each.settings);
    expect(settings.find(({ key }) => key === walkSecret.key)?.state).toBe('set');
    const [secret] = await queryTestDatabase(
      databaseUrl,
      `select p.organization_id::text as "organizationId", s.value from plugin_secrets s
       join installed_plugins p on p.id = s.installed_plugin_id
       where p.name = $1 and s.key = $2`,
      [name, walkSecret.key],
    );
    expect(
      secrets.unlock(String(secret?.value), {
        organizationId: String(secret?.organizationId),
        plugin: name,
        key: walkSecret.key,
      }),
      `${name}'s secret`,
    ).toBe(each.secret);
  }
  for (const [table, rows] of had.data) {
    const columns = Object.keys(rows[0] ?? {});
    const seen = await queryTestDatabase(
      databaseUrl,
      `select ${columns.map((column) => `${column}::text as ${column}`).join(', ')}
       from ${table} order by 1`,
    );
    expect(seen, table).toEqual(rows);
  }
  await expectPluginTextsSurvive(url, cookie, had.texts);
}

/** Every document's current version keeps the plugin texts it had, and has no other. */
async function expectPluginTextsSurvive(
  url: string,
  cookie: string,
  had: NonNullable<PluginStage['pluginTexts']>,
): Promise<void> {
  const { items } = await read<{ items: { id: string; title: string }[] }>(
    url,
    cookie,
    '/api/v1/documents?limit=100',
  );
  for (const { id, title } of items) {
    const { pluginTexts } = await read<{ pluginTexts: { plugin: string; text: string }[] }>(
      url,
      cookie,
      `/api/v1/documents/${id}/text`,
    );
    expect(
      pluginTexts.map(({ plugin, text }) => ({ plugin, text })),
      `${title}'s plugin texts`,
    ).toEqual(
      (had[title] ?? []).map(({ plugin, text }) => ({ plugin: walkPlugins[plugin].name, text })),
    );
  }
}
