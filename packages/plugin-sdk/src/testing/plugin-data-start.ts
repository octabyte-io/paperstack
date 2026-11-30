// Whether the plugin under test keeps plugin data, and starting it when it does (ADR 0099): only a
// plugin with a `migrations/` folder loads the code for it and PGlite, which are optional peer
// dependencies of the SDK, so a plugin without one needs neither installed.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import sdkPackage from '../../package.json' with { type: 'json' };
import type { PluginData } from './plugin-data/plugin-database.js';

/** The plugin whose data it is. */
interface DataPlugin {
  readonly name: string;
  readonly displayName: string;
}

/** The package a failed load couldn't find, when that is why it failed. */
function missingPackageOf(error: unknown): string | undefined {
  if ((error as { code?: unknown } | null)?.code !== 'ERR_MODULE_NOT_FOUND') return undefined;
  return /Cannot find (?:package|module) '((?:@[^/']+\/)?[^/']+)/u.exec(String(error))?.[1];
}

/** Rethrows a load that failed for a missing package, saying which to install. */
function needs(plugin: DataPlugin, error: unknown): never {
  const missing = missingPackageOf(error);
  if (missing === undefined) throw error;
  const range = (sdkPackage.peerDependencies as Record<string, string | undefined>)[missing];
  const install = range === undefined ? missing : `${missing}@${range}`;
  throw new Error(
    `The plugin ${plugin.name} keeps plugin data (it has a migrations/ folder), so its tests need ${missing}, which isn’t installed: add it as a dev dependency, such as with npm install --save-dev "${install}".`,
    { cause: error },
  );
}

/**
 * The data of `plugin`, whose folder is `folder`, started for one test environment; undefined
 * when the folder has no `migrations/`.
 */
export async function pluginDataIn(
  folder: string,
  plugin: DataPlugin,
): Promise<PluginData | undefined> {
  const keepsData = await stat(join(folder, 'migrations')).then(
    (found) => found.isDirectory(),
    () => false,
  );
  if (!keepsData) return undefined;
  const { startPluginData } = await import('./plugin-data/plugin-database.js').catch(
    (error: unknown) => needs(plugin, error),
  );
  let pglite: string;
  try {
    pglite = import.meta.resolve('@electric-sql/pglite');
  } catch (error) {
    needs(plugin, error);
  }
  return startPluginData(plugin, folder, pglite);
}
