import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import semver from 'semver';
import { afterAll, describe, expect, it } from 'vitest';

// What a plugin's imports of the libraries PaperStack supplies load in its own process (ADR 0074,
// ADR 0141): the SDK is the api's copy, and Drizzle is the copy kept for plugins, the one the
// plugin data package builds `ctx.db` on, whatever Drizzle the api itself runs on.

const run = promisify(execFile);
const hooks = new URL('./plugin-runner-imports.js', import.meta.url).href;

/** Runs `script` in a fresh Node process with the runner's import hooks, given `places` (or the runner's own). */
async function inRunnerProcess(script: string, places?: object): Promise<unknown> {
  const main = `const { registerSuppliedImports } = await import(${JSON.stringify(hooks)});
registerSuppliedImports(${places === undefined ? '' : JSON.stringify(places)});
${script}`;
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', main]);
  return JSON.parse(stdout) as unknown;
}

/** Writes a stand-in package `name` at `version` into the `node_modules` of `folder`. */
async function standIn(folder: string, name: string, version: string): Promise<void> {
  const packageFolder = join(folder, 'node_modules', name);
  await mkdir(join(packageFolder, 'pg-core'), { recursive: true });
  await writeFile(
    join(packageFolder, 'package.json'),
    JSON.stringify({
      name,
      version,
      type: 'module',
      exports: { '.': './index.js', './pg-core': './pg-core/index.js' },
    }),
  );
  const code = `export const copy = ${JSON.stringify(`${name}@${version}`)};\n`;
  await writeFile(join(packageFolder, 'index.js'), code);
  await writeFile(join(packageFolder, 'pg-core', 'index.js'), code);
}

describe('a plugin’s imports of the libraries PaperStack supplies', () => {
  const folders: string[] = [];

  afterAll(async () => {
    await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
  });

  it('load the plugins’ own Drizzle copy, not the api’s, and the api’s SDK, not the plugin’s', async () => {
    const root = await mkdtemp(join(tmpdir(), 'runner-imports-'));
    folders.push(root);
    const api = join(root, 'api');
    const pluginData = join(root, 'plugin-data');
    const plugin = join(root, 'plugin');
    // The api runs a newer Drizzle than the plugins' line; the plugin's project has its own copies.
    await standIn(api, 'drizzle-orm', '1.2.0');
    await standIn(api, '@octabyte-io/paperstack-plugin-sdk', '3.0.0');
    await standIn(pluginData, 'drizzle-orm', '0.45.9');
    await standIn(plugin, 'drizzle-orm', '0.44.0');
    await standIn(plugin, '@octabyte-io/paperstack-plugin-sdk', '2.0.0');
    await writeFile(
      join(plugin, 'index.js'),
      `import { copy as drizzle } from 'drizzle-orm';
import { copy as pgCore } from 'drizzle-orm/pg-core';
import { copy as sdk } from '@octabyte-io/paperstack-plugin-sdk';
export const copies = { drizzle, pgCore, sdk };
`,
    );

    const copies = await inRunnerProcess(
      `const { copies } = await import(${JSON.stringify(pathToFileURL(join(plugin, 'index.js')).href)});
console.log(JSON.stringify(copies));`,
      {
        sdkFrom: pathToFileURL(join(api, 'runner.js')).href,
        drizzleFrom: pathToFileURL(join(pluginData, 'index.js')).href,
      },
    );

    expect(copies).toEqual({
      drizzle: 'drizzle-orm@0.45.9',
      pgCore: 'drizzle-orm@0.45.9',
      sdk: '@octabyte-io/paperstack-plugin-sdk@3.0.0',
    });
  });

  it('load a Drizzle on the line the SDK promises in the runner as PaperStack installs it', async () => {
    const found = (await inRunnerProcess(
      `console.log(JSON.stringify(import.meta.resolve('drizzle-orm')));`,
    )) as string;

    const drizzleFolder = dirname(fileURLToPath(found));
    const { version } = JSON.parse(await readFile(join(drizzleFolder, 'package.json'), 'utf8')) as {
      version: string;
    };
    const sdkSchema = fileURLToPath(
      import.meta.resolve('@octabyte-io/paperstack-plugin-sdk/manifest.schema.json'),
    );
    const { peerDependencies } = JSON.parse(
      await readFile(join(dirname(sdkSchema), 'package.json'), 'utf8'),
    ) as { peerDependencies: Record<string, string> };
    const promised = peerDependencies['drizzle-orm'] ?? '';

    expect(semver.satisfies(version, promised), `${version} on ${promised}`).toBe(true);
    expect(semver.satisfies('0.46.0', promised), `the line ${promised} takes no new minor`).toBe(
      false,
    );
  });
});
