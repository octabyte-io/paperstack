import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkManifest } from '@octabyte-io/paperstack-plugin-sdk/manifest';

/** Why a folder can't be used as a plugin project, said in one line to whoever ran the command. */
export class NotAPluginProjectError extends Error {}

/** A plugin project: its root folder and what its `package.json` and `manifest.json` say. */
export interface PluginProject {
  folder: string;
  /** The plugin's name, from `manifest.json`: the name of its built folder. */
  pluginName: string;
  packageName: string;
  packageVersion: string;
  /** The manifest's `ui.file` and `ui.css`, when it names them; the server checks them in full. */
  ui: { file?: string; css?: string };
  /** The SDK's manifest check's warnings about `manifest.json`, each one line to print. */
  manifestWarnings: readonly string[];
}

function uiOf(manifest: Record<string, unknown>): PluginProject['ui'] {
  const ui = manifest.ui;
  if (typeof ui !== 'object' || ui === null) return {};
  const { file, css } = ui as Record<string, unknown>;
  return {
    ...(typeof file === 'string' ? { file } : {}),
    ...(typeof css === 'string' ? { css } : {}),
  };
}

async function readJsonObject(path: string): Promise<Record<string, unknown> | undefined> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new NotAPluginProjectError(`${path} isn't valid JSON: ${(error as Error).message}`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new NotAPluginProjectError(`${path} must hold a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function requiredText(fields: Record<string, unknown>, field: string, file: string): string {
  const value = fields[field];
  if (typeof value !== 'string' || value === '') {
    throw new NotAPluginProjectError(`${file} has no "${field}".`);
  }
  return value;
}

/**
 * Reads the plugin project whose root is `folder`: a `package.json` and a `manifest.json` side by
 * side. Throws {@link NotAPluginProjectError} when the folder isn't one, or its files can't be read.
 */
export async function readPluginProject(folder: string): Promise<PluginProject> {
  const packageJson = await readJsonObject(join(folder, 'package.json'));
  const manifest = await readJsonObject(join(folder, 'manifest.json'));
  if (packageJson === undefined || manifest === undefined) {
    throw new NotAPluginProjectError(
      'No package.json and manifest.json here: run this inside a plugin project.',
    );
  }
  const pluginName = requiredText(manifest, 'name', 'manifest.json');
  // The name becomes a folder under `build/`; the server checks the full name rule itself.
  if (/[/\\]/.test(pluginName) || pluginName.startsWith('.')) {
    throw new NotAPluginProjectError(
      `manifest.json's "name" can't be a folder name: ${pluginName}`,
    );
  }
  return {
    folder,
    pluginName,
    packageName: requiredText(packageJson, 'name', 'package.json'),
    packageVersion: requiredText(packageJson, 'version', 'package.json'),
    ui: uiOf(manifest),
    // Its problems are the server's to report: `paperstack dev` shows them from there.
    manifestWarnings: checkManifest(manifest).warnings,
  };
}
