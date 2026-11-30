// The Compose project of `pnpm upgrade-check` (scripts/upgrade-check.ts), run as an admin runs an install:
// first from the `compose.yaml` attached to the earlier release, then from today's, under the same project
// name, so the database and file volumes carry over. One `.env` is written once in the run's folder and kept
// for both; its plugins, OCR languages and backups folders are empty folders there, the plugins folder holding
// only Auto-tag as the earlier release built it. Removed with its volumes, synchronously, so it also goes on
// Ctrl+C and at the hard stop. Also how the check reads the install as an admin would: commands in the api
// container, `psql` in the postgres container and the api's log.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFile, chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { repoAddress } from '../apps/web/src/guide-link.ts';
import { plainNpmEnv } from './release-check-run.ts';
import { rootDir, runChecked } from './smoke-compose.ts';
import { webPort } from './smoke-http.ts';

const project = 'paperstack-upgrade-check';
/** The repository whose GitHub Releases the check reads. */
export const repository =
  process.env['GITHUB_REPOSITORY'] ?? new URL(repoAddress).pathname.replace(/^\//u, '');
/** Today's Compose file, the one switched to. */
export const todaysCompose = join(rootDir, 'compose.yaml');
/** How long `docker compose up --wait` may wait for the install to be healthy. */
const waitSeconds = 300;

/** The folders the api has inside its container (compose.yaml, apps/api/Dockerfile). */
const apiFolders = [
  '/var/lib/paperstack/plugins',
  '/usr/share/tessdata/extra',
  '/var/lib/paperstack/backups',
];

/** The fixed name of the plugin built from the earlier release's sources, and its folder in the plugins folder. */
export const releasePlugin = 'auto-tag';

/** The PaperStack images a Compose file runs: its api (also the worker's) and its web `image:` lines. */
export function paperstackImages(composeText: string): string[] {
  const images = [...composeText.matchAll(/^\s*image:\s*(\S+\/paperstack-(?:api|web):\S+)\s*$/gm)];
  const named = [...new Set(images.map(([, image = '']) => image))];
  if (named.length !== 2) {
    throw new Error(
      `Expected the api and web images in the Compose file, found: ${named.join(', ')}`,
    );
  }
  return named;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether Docker on this computer has `image`. */
export const hasImage = (image: string) =>
  spawnSync('docker', ['image', 'inspect', image], { stdio: 'ignore' }).status === 0;

/** Builds today's api and web images from this checkout, as tagged in today's Compose file. */
export async function buildTodaysImages(): Promise<void> {
  await runChecked('docker', ['compose', '--file', todaysCompose, 'build', 'api', 'web'], {
    cwd: rootDir,
  });
}

/**
 * Downloads the `compose.yaml` attached to release `version` into `folder` and pulls its two PaperStack images
 * (unless Docker has them already); fails, naming the image, when one can't be pulled. Answers the file.
 */
export async function getRelease(version: string, folder: string): Promise<string> {
  const into = join(folder, `release-${version}`);
  await mkdir(into);
  await runChecked(
    'gh',
    ['release', 'download', `v${version}`, '--repo', repository, '--pattern', 'compose.yaml'],
    { cwd: into },
  ).catch((error: unknown) => {
    throw new Error(
      `Can't download the compose.yaml of PaperStack ${version}'s release: ${reason(error)}`,
    );
  });
  const composeFile = join(into, 'compose.yaml');
  for (const image of paperstackImages(await readFile(composeFile, 'utf8'))) {
    if (hasImage(image)) continue;
    await runChecked('docker', ['pull', image], { cwd: rootDir }).catch((error: unknown) => {
      throw new Error(`Can't pull ${image} of PaperStack ${version}: ${reason(error)}`);
    });
  }
  return composeFile;
}

const lines = (settings: Readonly<Record<string, string>>) =>
  Object.entries(settings)
    .map(([name, value]) => `${name}=${value}\n`)
    .join('');

/**
 * The run's install: its `.env` and plugins folder, written once and kept through the switch, and the Compose
 * file it runs from (none until it first starts). The run makes one and hands it to each step that reads it.
 */
export class Install {
  private readonly envFile: string;
  private readonly pluginsFolder: string;
  private composeFile: string | undefined;
  private removed = false;

  private constructor(envFile: string, pluginsFolder: string) {
    this.envFile = envFile;
    this.pluginsFolder = pluginsFolder;
  }

  /**
   * Writes the install's `.env` into `folder` with a fresh secrets key, this check's web port and its own empty
   * plugins, OCR languages and backups folders, writable by the api's user (uid 1000), as a new install has.
   */
  static async writeIn(folder: string): Promise<Install> {
    const settings: Record<string, string> = {
      WEB_PORT: webPort,
      SECRETS_KEY: randomBytes(32).toString('hex'),
    };
    for (const [setting, name] of [
      ['PLUGINS_FOLDER', 'plugins'],
      ['OCR_LANGUAGES_FOLDER', 'ocr-languages'],
      ['BACKUPS_FOLDER', 'backups'],
    ] as const) {
      settings[setting] = join(folder, name);
      await mkdir(settings[setting]);
      await chmod(settings[setting], 0o777);
    }
    const install = new Install(join(folder, '.env'), settings['PLUGINS_FOLDER'] ?? '');
    await writeFile(install.envFile, lines(settings));
    return install;
  }

  /** Adds `settings` to the kept `.env`, as an admin does for a setting the new release makes required. */
  async addSettings(settings: Readonly<Record<string, string>>): Promise<void> {
    await appendFile(this.envFile, lines(settings));
  }

  /**
   * Runs the install from `composeFile` (`docker compose up -d`, as an admin does after downloading it) and
   * waits until every service is healthy; today's images are never pulled, the earlier ones are already here.
   */
  async runFrom(composeFile: string): Promise<void> {
    this.composeFile = composeFile;
    const pull = composeFile === todaysCompose ? 'never' : 'missing';
    await runChecked(
      'docker',
      this.compose(
        ...['up', '--detach', '--no-build', '--pull', pull],
        ...['--wait', '--wait-timeout', String(waitSeconds)],
      ),
      { cwd: rootDir },
    );
  }

  /** `docker compose exec -T api <command>` on the running install, given `input`; answers what it printed. */
  inApi(command: string[], input = ''): string {
    return this.inService('api', command, input);
  }

  /**
   * The rows `sql` reads with `psql` in the install's postgres container, each its columns joined by `|`, as an
   * admin reads the database by hand.
   */
  databaseRows(sql: string): string[] {
    const printed = this.inService('postgres', [
      ...['psql', '--username', 'paperstack', '--dbname', 'paperstack'],
      ...['--no-align', '--tuples-only', '--set', 'ON_ERROR_STOP=1', '--command', sql],
    ]);
    return printed.split('\n').filter((line) => line !== '');
  }

  /** Everything the api has logged since its container started (the one running now). */
  apiLog(): string {
    const ran = spawnSync('docker', this.compose('logs', '--no-color', 'api'), {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    return ran.stdout + ran.stderr;
  }

  /**
   * Builds Auto-tag from the git tag of release `version`, as that release built it: its sources at the tag in
   * a throwaway folder under `folder`, only Auto-tag and the workspace packages it needs installed and built
   * there, then its built code and migrations put in the install's plugins folder, where they stay through the
   * switch.
   */
  async buildReleaseAutoTag(version: string, folder: string): Promise<void> {
    const checkout = join(folder, `sources-${version}`);
    const archive = join(folder, `sources-${version}.tar`);
    await mkdir(checkout);
    await runChecked('git', ['archive', '--output', archive, `v${version}`], { cwd: rootDir });
    await runChecked('tar', ['--extract', '--file', archive, '--directory', checkout], {
      cwd: rootDir,
    });
    await rm(archive);
    const source = join(checkout, 'plugins', releasePlugin);
    const { name } = JSON.parse(await readFile(join(source, 'package.json'), 'utf8')) as {
      name: string;
    };
    // Its own lockfile, without the repository's scripts (its git hooks need a clone).
    const env = plainNpmEnv();
    await runChecked(
      'pnpm',
      ['install', '--frozen-lockfile', '--ignore-scripts', '--filter', `${name}...`],
      { cwd: checkout, env },
    );
    await runChecked('pnpm', ['--filter', `${name}...`, 'run', 'build'], { cwd: checkout, env });
    const target = join(this.pluginsFolder, releasePlugin);
    for (const file of ['manifest.json', 'package.json', 'dist', 'migrations']) {
      await cp(join(source, file), join(target, file), { recursive: true });
    }
  }

  /** Prints the last api and worker log lines, to see why the check failed. */
  printLastLogLines(): void {
    if (this.composeFile === undefined) return;
    console.error('\nThe last api and worker log lines:');
    this.composeNow('logs', '--no-color', '--tail', '40', 'api', 'worker');
  }

  /** Removes the project with its containers, network and volumes, once; the run's folder goes after it. */
  remove(): void {
    if (this.removed) return;
    this.removed = true;
    if (this.composeFile !== undefined) {
      // Lets this computer's user remove what the api wrote into its folders (its user is uid 1000).
      this.composeNow('exec', '-T', '--user', 'root', 'api', 'chmod', '-R', 'a+rwX', ...apiFolders);
    }
    this.composeNow('down', '--volumes', '--remove-orphans');
  }

  /**
   * The arguments of `docker compose <args>` on this check's project, with the kept `.env`, from the Compose
   * file the install runs from (today's before it first starts).
   */
  private compose(...args: string[]): string[] {
    return [
      ...['compose', '--project-name', project, '--env-file', this.envFile],
      ...['--file', this.composeFile ?? todaysCompose, ...args],
    ];
  }

  /**
   * `docker compose exec -T <service> <command>` on the running install, given `input`; answers what it
   * printed and throws when it fails.
   */
  private inService(service: string, command: string[], input = ''): string {
    const ran = spawnSync('docker', this.compose('exec', '-T', service, ...command), {
      cwd: rootDir,
      input,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (ran.status !== 0) {
      throw new Error(
        `${command.join(' ')} exited with ${String(ran.status)}:\n${ran.stdout}${ran.stderr}`,
      );
    }
    return ran.stdout;
  }

  /** Runs `docker compose <args>` on the install, printing to the terminal, whatever happens. */
  private composeNow(...args: string[]): void {
    spawnSync('docker', this.compose(...args), {
      cwd: rootDir,
      stdio: ['ignore', 'inherit', 'inherit'],
    });
  }
}
