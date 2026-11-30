// `pnpm scaffold-check`: the release check that an outside developer with only Node 24 and npm can start a
// plugin from the public packages alone (ADR 0095). Run by the release workflow after the smoke test and
// before anything is pushed or published, and runnable on a laptop with Docker.
//
// It packs the api client, the SDK, the dev package and the scaffold exactly as they will be published,
// fails if any of them names a private @paperstack package, lacks its LICENSE or says any `license` but
// Apache-2.0, and publishes them to a private npm server
// (Verdaccio, pinned image) that passes every other library through from npm. In an empty temporary folder
// it then runs `npx create-paperstack-plugin my-plugin --yes` against that server (installing with npm),
// `npm run typecheck`, `npm test` (the starter's example tests, with no PGlite) and `npm run build`, and checks the shape of `build/my-plugin/`. Then it runs the
// project under `paperstack dev` on the PaperStack images built on this computer, reloads it both ways
// and clicks its "Say hello" button in Chromium (scripts/scaffold-check-dev.ts). The Verdaccio
// container, the dev project's containers and volumes and the temporary folder are removed every
// time, pass or fail.
// pnpm and yarn are not checked; only npm is promised.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { publicPackageLicense } from '../packages/core-license/src/core-license.ts';
import { publicPackages } from './publish-packages.ts';
import { plainNpmEnv, ReleaseCheckRun } from './release-check-run.ts';
import { checkDev } from './scaffold-check-dev.ts';
import { cleanUpDev } from './scaffold-check-dev-run.ts';
import { rootDir, runChecked, runReleaseCheck } from './smoke-compose.ts';

/** Verdaccio's official image, pinned by version and digest so a new release can't change the run. */
const verdaccioImage =
  'verdaccio/verdaccio:6.11.1@sha256:82f4decaf1c9eff885bf7a1227335f78581ff715288d5f38898e67e28b3bfbdd';
/** The plugin the check scaffolds, as an outside developer would name it. */
const pluginName = 'my-plugin';
const sdkName = '@octabyte-io/paperstack-plugin-sdk';
const dependencyFields = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;

/** The parts of a packed package's `package.json` the check reads. */
export type PackedManifest = { readonly name: string } & Partial<
  Record<(typeof dependencyFields)[number] | 'devDependencies', Record<string, string>>
>;

/** The private `@paperstack/*` packages npm would install with the package of `manifest`. */
export function privatePackagesOf(manifest: PackedManifest): string[] {
  return dependencyFields.flatMap((field) =>
    Object.keys(manifest[field] ?? {}).filter((name) => name.startsWith('@paperstack/')),
  );
}

/**
 * Fails, naming each packed package and the private `@paperstack/*` packages it names, when any of
 * `manifests` would make npm install a package that is never published. Dev dependencies don't count:
 * npm never installs them for whoever installs the package.
 */
export function refusePrivatePackages(manifests: readonly PackedManifest[]): void {
  const lines = manifests.flatMap((manifest) => {
    const named = privatePackagesOf(manifest);
    return named.length === 0 ? [] : [`${manifest.name} names ${named.join(', ')}`];
  });
  if (lines.length > 0) {
    throw new Error(
      `Packed public packages name private @paperstack packages, which nobody outside the repo can install:\n${lines.join('\n')}`,
    );
  }
}

/** What is wrong with the license of the packed package `tarball`, one line each. */
async function packedLicenseProblems(tarball: string): Promise<string[]> {
  const cwd = dirname(tarball);
  const files = (await runChecked('tar', ['-tzf', tarball], { cwd })).split('\n');
  const { license } = JSON.parse(
    await runChecked('tar', ['-xOzf', tarball, 'package/package.json'], { cwd }),
  ) as { license?: unknown };
  const problems: string[] = [];
  if (!files.includes('package/LICENSE')) problems.push('the tarball holds no LICENSE');
  if (license !== publicPackageLicense) {
    const found =
      license === undefined ? 'has no "license"' : `says "license": ${JSON.stringify(license)}`;
    problems.push(`package.json ${found}; it should be "${publicPackageLicense}"`);
  }
  return problems;
}

/**
 * Fails, naming each packed package and what is wrong, when any tarball of `packs` lacks its
 * `LICENSE` or its `package.json` doesn't say `"license": "Apache-2.0"` (ADR 0154).
 */
export async function refuseUnlicensedPackages(
  packs: readonly { readonly tarball: string; readonly manifest: PackedManifest }[],
): Promise<void> {
  const lines: string[] = [];
  for (const { tarball, manifest } of packs) {
    for (const problem of await packedLicenseProblems(tarball)) {
      lines.push(`${manifest.name}: ${problem}`);
    }
  }
  if (lines.length > 0) {
    throw new Error(`Packed public packages lack their license:\n${lines.join('\n')}`);
  }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/**
 * What is wrong with the built plugin folder `folder` of the plugin `name`, one line each: it must hold
 * the trimmed `package.json`, the manifest of that plugin and `dist/index.js`, and never the SDK (no
 * `node_modules/`, and the bundle imports the SDK, which PaperStack supplies, instead of carrying it).
 */
export async function builtPluginProblems(folder: string, name: string): Promise<string[]> {
  const read = async (path: string) =>
    (await exists(join(folder, path))) ? readFile(join(folder, path), 'utf8') : undefined;
  const problems: string[] = [];
  const packageText = await read('package.json');
  const manifestText = await read('manifest.json');
  const bundle = await read('dist/index.js');
  for (const [path, text] of [
    ['package.json', packageText],
    ['manifest.json', manifestText],
    ['dist/index.js', bundle],
  ] as const) {
    if (text === undefined) problems.push(`${path} is missing`);
  }
  if (packageText !== undefined) {
    const trimmed = { name, version: '0.1.0', type: 'module', main: 'dist/index.js' };
    const found: unknown = JSON.parse(packageText);
    if (JSON.stringify(found) !== JSON.stringify(trimmed)) {
      problems.push(`package.json is not the trimmed one: ${JSON.stringify(found)}`);
    }
  }
  if (manifestText !== undefined) {
    const named = (JSON.parse(manifestText) as { name?: unknown }).name;
    if (named !== name) {
      problems.push(`manifest.json names the plugin ${JSON.stringify(named)}, not "${name}"`);
    }
  }
  if (await exists(join(folder, 'node_modules'))) problems.push('the folder holds node_modules/');
  if (bundle !== undefined && !new RegExp(`from\\s*["']${sdkName}["']`).test(bundle)) {
    problems.push(`dist/index.js does not import ${sdkName}, so the SDK was bundled in`);
  }
  return problems;
}

/**
 * Verdaccio's settings: the packed packages are only ever served from what was published to it (never
 * from npm, which may hold an older copy of the same version), every other library comes from npm.
 */
function verdaccioConfig(packed: readonly string[]): string {
  const own = packed.map((name) => `  '${name}':\n    access: $all\n    publish: $authenticated\n`);
  return [
    'storage: /verdaccio/storage/data',
    'auth:\n  htpasswd:\n    file: /verdaccio/storage/htpasswd',
    'uplinks:\n  npmjs:\n    url: https://registry.npmjs.org/',
    `packages:\n${own.join('')}  '**':\n    access: $all\n    proxy: npmjs`,
    'max_body_size: 100mb',
    'log:\n  type: stdout\n  format: pretty\n  level: warn',
    '',
  ].join('\n');
}

const run = new ReleaseCheckRun('scaffold-check');
const { say } = run;

/** The Verdaccio container of this run, removed by `cleanUp`. */
const verdaccio = { container: `paperstack-scaffold-check-${String(process.pid)}`, started: false };

/**
 * Removes the dev project, the Verdaccio container (and its storage) and the temporary folder.
 * Synchronous, so it also runs on Ctrl+C.
 */
function cleanUp(): void {
  cleanUpDev();
  if (verdaccio.started) {
    spawnSync('docker', ['rm', '--force', '--volumes', verdaccio.container], { stdio: 'ignore' });
    verdaccio.started = false;
  }
  run.removeFolder();
}

/**
 * Builds the workspace packages `names` and packs each as published into the new folder `packed`;
 * answers each tarball with its manifest, in the order of `names`.
 */
export async function packPackages(
  names: readonly string[],
  packed: string,
): Promise<{ tarball: string; manifest: PackedManifest }[]> {
  await runChecked(
    'pnpm',
    ['exec', 'turbo', 'run', 'build', ...names.map((name) => `--filter=${name}`)],
    { cwd: rootDir },
  );
  await mkdir(packed);
  const packs = [];
  for (const name of names) {
    const before = new Set(await readdir(packed));
    await runChecked('pnpm', ['--filter', name, 'pack', '--pack-destination', packed], {
      cwd: rootDir,
    });
    const [tarball, ...more] = (await readdir(packed)).filter((file) => !before.has(file));
    if (tarball === undefined || more.length > 0)
      throw new Error(`pnpm pack of ${name} gave no one tarball`);
    const manifest = JSON.parse(
      await runChecked('tar', ['-xOzf', join(packed, tarball), 'package/package.json'], {
        cwd: packed,
      }),
    ) as PackedManifest;
    packs.push({ tarball: join(packed, tarball), manifest });
  }
  return packs;
}

/** Starts Verdaccio serving `packed` (by name) on a free port of 127.0.0.1 and answers its address once it answers. */
async function startVerdaccio(packed: readonly string[]): Promise<string> {
  const config = join(run.folder, 'verdaccio.yaml');
  await writeFile(config, verdaccioConfig(packed));
  // Behind a proxy that re-signs TLS, Verdaccio's way to npm needs the certificates this computer's Node trusts.
  const extraCertificates = process.env['NODE_EXTRA_CA_CERTS'];
  const trust =
    extraCertificates === undefined
      ? []
      : [
          '--volume',
          `${extraCertificates}:/verdaccio/conf/extra-ca.crt:ro`,
          '--env',
          'NODE_EXTRA_CA_CERTS=/verdaccio/conf/extra-ca.crt',
        ];
  verdaccio.started = true;
  await runChecked(
    'docker',
    [
      'run',
      '--detach',
      '--rm',
      '--name',
      verdaccio.container,
      '--publish',
      '127.0.0.1::4873',
      '--volume',
      `${config}:/verdaccio/conf/config.yaml:ro`,
      ...trust,
      verdaccioImage,
    ],
    { cwd: run.folder },
  );
  const port = (
    await runChecked('docker', ['port', verdaccio.container, '4873/tcp'], { cwd: run.folder })
  )
    .trim()
    .split('\n')[0]
    ?.split(':')
    .at(-1);
  const address = `http://127.0.0.1:${port ?? ''}`;
  for (let tries = 0; tries < 60; tries++) {
    const answer = await fetch(`${address}/-/ping`).catch(() => undefined);
    if (answer?.ok) return address;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Verdaccio did not answer at ${address} within 60 s`);
}

/** Signs up a throwaway user on Verdaccio and answers its token. */
async function verdaccioToken(address: string): Promise<string> {
  const user = 'scaffold-check';
  const answer = await fetch(`${address}/-/user/org.couchdb.user:${user}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: user, password: 'scaffold-check' }),
  });
  const { token } = (await answer.json()) as { token?: string };
  if (!answer.ok || token === undefined) {
    throw new Error(`Verdaccio refused the sign-up with ${String(answer.status)}`);
  }
  return token;
}

/** The environment npm runs in, set to install from Verdaccio with a user config and a cache inside the temporary folder. */
function npmEnv(address: string): NodeJS.ProcessEnv {
  return plainNpmEnv({
    npm_config_registry: `${address}/`,
    npm_config_userconfig: join(run.folder, '.npmrc'),
    npm_config_cache: join(run.folder, 'npm-cache'),
  });
}

async function scaffoldCheck(): Promise<void> {
  await run.makeFolder();
  const names = publicPackages.map(
    (folder) =>
      (
        JSON.parse(readFileSync(join(rootDir, folder, 'package.json'), 'utf8')) as {
          name: string;
        }
      ).name,
  );
  say(`building ${names.join(', ')}`);
  const packs = await packPackages(names, join(run.folder, 'packed'));
  refusePrivatePackages(packs.map(({ manifest }) => manifest));
  say('no packed package names a private @paperstack package');
  await refuseUnlicensedPackages(packs);
  say(`every packed package holds LICENSE and says "license": "${publicPackageLicense}"`);

  const address = await startVerdaccio(packs.map(({ manifest }) => manifest.name));
  say(`Verdaccio answers at ${address}`);
  const token = await verdaccioToken(address);
  await writeFile(
    join(run.folder, '.npmrc'),
    `//${address.slice('http://'.length)}/:_authToken=${token}\n`,
  );
  const env = npmEnv(address);
  for (const { tarball, manifest } of packs) {
    await runChecked('npm', ['publish', tarball, '--tag', 'latest'], { cwd: run.folder, env });
    say(`published ${manifest.name} to Verdaccio`);
  }

  const projects = join(run.folder, 'projects');
  await mkdir(projects);
  await runChecked('npx', ['--yes', 'create-paperstack-plugin', pluginName, '--yes'], {
    cwd: projects,
    env,
  });
  say(`npx create-paperstack-plugin ${pluginName} --yes made and installed the project`);
  const project = join(projects, pluginName);
  await runChecked('npm', ['run', 'typecheck'], { cwd: project, env });
  say('npm run typecheck passes');
  await runChecked('npm', ['test'], { cwd: project, env });
  say('npm test passes the starter’s example tests');
  await runChecked('npm', ['run', 'build'], { cwd: project, env });
  const problems = await builtPluginProblems(join(project, 'build', pluginName), pluginName);
  if (problems.length > 0) {
    throw new Error(`npm run build wrote build/${pluginName}/ wrongly:\n${problems.join('\n')}`);
  }
  say(
    `npm run build wrote build/${pluginName}/ with the trimmed package.json, the manifest and dist/index.js, no SDK`,
  );
  // Every public package is at PaperStack's version, which the images built here are tagged with.
  const { version } = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as {
    version: string;
  };
  await checkDev({ project, env, pluginName, version, say });
}

if (import.meta.main) await runReleaseCheck(scaffoldCheck, cleanUp, say);
