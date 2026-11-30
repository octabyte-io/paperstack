// `pnpm sdk-testing-check`: the release check that the Plugin SDK's test utilities work as plugin
// authors get them from npm, not just inside the workspace (ADR 0104). Run by the release workflow
// after the production build; runnable on a laptop with Node 24 and npm (it downloads from npm).
//
// It packs the SDK and the api client exactly as they will be published and fails if the packed SDK
// names any private @paperstack package, in its package.json's dependencies or in any of its files,
// or lacks its THIRD-PARTY-NOTICES.txt (the outside code its bundles inline, ADR 0155), and fails if
// either tarball lacks its LICENSE or says any `license` but Apache-2.0.
// Then it installs both into an empty temporary folder with only npm, plus PGlite, Drizzle and pg
// (which Drizzle's node-postgres handle, and so `ctx.db`, is built on), and runs a tiny plugin's tests
// there (scripts/sdk-testing-check-plugin.ts: one migration, the environment starting, plugin data
// written and read back, a refusal coming back, the main entry's field value rules answering) under
// Vitest, Jest (with its ESM flag) and `node:test`. A second folder is installed without PGlite,
// where the same tests must fail with the message naming the package to install. The temporary
// folder is removed every time, pass or fail.
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

import { publicPackageLicense } from '../packages/core-license/src/core-license.ts';
import { plainNpmEnv, ReleaseCheckRun } from './release-check-run.ts';
import {
  type PackedManifest,
  packPackages,
  privatePackagesOf,
  refuseUnlicensedPackages,
} from './scaffold-check.ts';
import { pluginFiles, pluginName } from './sdk-testing-check-plugin.ts';
import { rootDir, runChecked, runReleaseCheck } from './smoke-compose.ts';

const sdkName = '@octabyte-io/paperstack-plugin-sdk';
const clientName = '@octabyte-io/paperstack-api-client';
const pglite = '@electric-sql/pglite';
/** Jest, pinned so a new release can't change the run; Vitest is the workspace's own version. */
const jestVersion = '30.5.2';

/**
 * Each file of the unpacked package in `folder` that names a private `@paperstack/*` package, with
 * the packages it names, one line each, sorted by path. In `package.json` only what npm installs
 * counts (dev dependencies don't); in every other file, any mention does.
 */
export async function privateNamesIn(folder: string): Promise<string[]> {
  const lines: string[] = [];
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const file = relative(folder, path);
    const text = await readFile(path, 'utf8');
    const named =
      file === 'package.json'
        ? privatePackagesOf(JSON.parse(text) as PackedManifest)
        : [...new Set(text.match(/@paperstack\/[\w.-]+/gu))].sort();
    if (named.length > 0) lines.push(`${file} names ${named.join(', ')}`);
  }
  return lines.sort();
}

/** The notices file the SDK's pack step writes for the outside code its bundles inline. */
const noticesFile = 'THIRD-PARTY-NOTICES.txt';

/** What is wrong with the third-party notices of the unpacked package in `folder`, if anything. */
export async function noticesProblem(folder: string): Promise<string | undefined> {
  const found = await stat(join(folder, noticesFile)).catch(() => undefined);
  if (found?.isFile() !== true) return `${noticesFile} is missing`;
  return found.size === 0 ? `${noticesFile} is empty` : undefined;
}

const run = new ReleaseCheckRun('sdk-testing-check');
const { say } = run;

/** The environment npm and the runners get, without colours in what they print. */
const plainEnv = () => plainNpmEnv({ NO_COLOR: '1' });

/** The range the SDK's package.json gives its peer dependency `name`. */
function peerRange(name: string): string {
  const { peerDependencies } = JSON.parse(
    readFileSync(join(rootDir, 'packages/plugin-sdk/package.json'), 'utf8'),
  ) as { peerDependencies: Record<string, string | undefined> };
  const range = peerDependencies[name];
  if (range === undefined) throw new Error(`The plugin SDK names no range for ${name}`);
  return range;
}

/** The workspace's own Vitest version. */
function vitestVersion(): string {
  const { devDependencies } = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as {
    devDependencies: Record<string, string>;
  };
  return devDependencies['vitest'] ?? '';
}

/** Writes the tiny plugin into the new folder `project` and installs `libraries` there with npm. */
async function pluginProject(project: string, libraries: readonly string[]): Promise<void> {
  await mkdir(project);
  await writeFile(
    join(project, 'package.json'),
    `${JSON.stringify({ name: pluginName, private: true, type: 'module', jest: { transform: {} } }, null, 2)}\n`,
  );
  for (const [path, text] of Object.entries(pluginFiles)) {
    await mkdir(dirname(join(project, path)), { recursive: true });
    await writeFile(join(project, path), text);
  }
  await runChecked('npm', ['install', '--save-dev', ...libraries], {
    cwd: project,
    env: plainEnv(),
  });
}

/** How each runner runs the tiny plugin's tests, from the project's own `node_modules`. */
const runners: Record<string, string[]> = {
  Vitest: ['node_modules/vitest/vitest.mjs', 'run', 'tests/vitest'],
  Jest: ['--experimental-vm-modules', 'node_modules/jest/bin/jest.js', 'tests/jest'],
  'node:test': ['--test', 'tests/node/plugin.test.js'],
};

/** Runs the tiny plugin's tests in `project` under `runner`; throws with its output when they fail. */
function runTests(project: string, runner: string): Promise<string> {
  return runChecked(process.execPath, runners[runner] ?? [], { cwd: project, env: plainEnv() });
}

async function sdkTestingCheck(): Promise<void> {
  await run.makeFolder();
  say(`building and packing ${clientName} and ${sdkName}`);
  const packs = await packPackages([clientName, sdkName], join(run.folder, 'packed'));
  const tarballs = packs.map(({ tarball }) => tarball);
  const sdkTarball = packs.find(({ manifest }) => manifest.name === sdkName)?.tarball;
  if (sdkTarball === undefined) throw new Error(`Packing gave no tarball of ${sdkName}`);
  await refuseUnlicensedPackages(packs);
  say(
    `the packed ${clientName} and ${sdkName} hold LICENSE and say "license": "${publicPackageLicense}"`,
  );

  const unpacked = join(run.folder, 'unpacked');
  await mkdir(unpacked);
  await runChecked('tar', ['-xzf', sdkTarball, '-C', unpacked], { cwd: run.folder });
  const named = await privateNamesIn(join(unpacked, 'package'));
  if (named.length > 0) {
    throw new Error(
      `The packed ${sdkName} names private @paperstack packages, which nobody outside the repo can install:\n${named.join('\n')}`,
    );
  }
  say(`the packed ${sdkName} names no private @paperstack package`);
  const notices = await noticesProblem(join(unpacked, 'package'));
  if (notices !== undefined) throw new Error(`The packed ${sdkName} is unfit for npm: ${notices}`);
  say(`the packed ${sdkName} holds its ${noticesFile}`);

  const dataLibraries = [`drizzle-orm@${peerRange('drizzle-orm')}`, `pg@${peerRange('pg')}`];
  const withPglite = join(run.folder, 'with-pglite');
  await pluginProject(withPglite, [
    ...tarballs,
    `${pglite}@${peerRange(pglite)}`,
    ...dataLibraries,
    `vitest@${vitestVersion()}`,
    `jest@${jestVersion}`,
  ]);
  say(
    `installed the packed packages, ${pglite}, drizzle-orm, pg, Vitest and Jest into an empty folder`,
  );
  for (const runner of Object.keys(runners)) {
    await runTests(withPglite, runner);
    say(`the tiny plugin's tests pass under ${runner}`);
  }

  const withoutPglite = join(run.folder, 'without-pglite');
  await pluginProject(withoutPglite, [...tarballs, ...dataLibraries]);
  const failed = await runTests(withoutPglite, 'node:test').then(
    (printed) => {
      throw new Error(`Without ${pglite} the tiny plugin's tests passed:\n${printed}`);
    },
    (error: unknown) => (error as Error).message,
  );
  const install = `npm install --save-dev "${pglite}@${peerRange(pglite)}"`;
  if (!failed.includes(install)) {
    throw new Error(
      `Without ${pglite} the tiny plugin's tests failed without saying to run ${install}:\n${failed}`,
    );
  }
  say(`without ${pglite} the tests fail saying to run ${install}`);
}

if (import.meta.main) {
  await runReleaseCheck(
    sdkTestingCheck,
    () => {
      run.removeFolder();
    },
    say,
  );
}
