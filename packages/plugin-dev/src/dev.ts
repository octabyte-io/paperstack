import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { buildPlugin } from './build-plugin.js';
import { apiImage, devComposeFile, localAddress } from './dev-compose.js';
import { devSignIn, type PluginStatus, setUpDev } from './dev-setup.js';
import type { Docker } from './docker.js';
import { type LogFilter, shownLogLine } from './log-filter.js';
import { devPackageVersion } from './package-version.js';
import { type CommandOutput, printManifestWarnings, secondsSince } from './paperstack.js';
import { readPluginProject } from './plugin-project.js';
import { readLoadedFolder, type Restart, reloadDecision } from './restart-needed.js';
import { type AfterRebuild, watchPlugin } from './watch-plugin.js';

/** How `paperstack dev` was asked to run, from its flags. */
export interface DevOptions {
  port: number;
  mailPort: number;
  /** Remove the project's containers and data before starting. */
  fresh: boolean;
  /** Show every log line, not only the plugin's own, warnings and errors. */
  verbose: boolean;
}

/** Where `paperstack dev` runs: the project's folder, Docker, and the Ctrl+C that stops it. */
export interface DevSurroundings {
  folder: string;
  docker: Docker;
  stop: AbortSignal;
}

const sdkName = '@octabyte-io/paperstack-plugin-sdk';
const installLine = (name: string, version: string) =>
  `npm install --save-dev --save-exact ${name}@${version}`;

/** The installed SDK's version, read from the project's `node_modules`; undefined when missing. */
async function installedSdkVersion(folder: string): Promise<string | undefined> {
  try {
    const text = await readFile(join(folder, 'node_modules', sdkName, 'package.json'), 'utf8');
    const { version } = JSON.parse(text) as { version?: unknown };
    return typeof version === 'string' ? version : undefined;
  } catch {
    return undefined;
  }
}

/** Why the SDK and this package can't run together, with the line that fixes it; undefined when they can. */
function versionProblem(sdkVersion: string | undefined): string | undefined {
  if (sdkVersion === undefined) {
    return `The plugin SDK isn't installed. Run: ${installLine(sdkName, devPackageVersion)}`;
  }
  if (sdkVersion === devPackageVersion) return undefined;
  return [
    `The plugin SDK is ${sdkVersion} but paperstack dev is ${devPackageVersion}: they must be the same version.`,
    `Run: ${installLine('@octabyte-io/paperstack-plugin-dev', sdkVersion)}`,
  ].join('\n');
}

/** Whether nothing listens on `port` on 127.0.0.1, where the dev stack publishes. */
function portIsFree(port: number): Promise<boolean> {
  const server = createServer();
  return new Promise((resolve) => {
    server.once('error', () => {
      resolve(false);
    });
    server.listen(port, '127.0.0.1', () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}

/** Docker's answer when an image of this version isn't in the registry. */
const unpublished =
  /manifest unknown|failed to resolve reference|pull access denied|error from registry: denied|: not found/i;

/** The containers each restart takes, in the order Compose restarts them, and how it's said. */
const restarts: Record<Exclude<Restart, 'none'>, { services: string[]; line: string }> = {
  worker: { services: ['worker'], line: 'Restarting worker…' },
  'api-and-worker': { services: ['api', 'worker'], line: 'Restarting api and worker…' },
};

/** Prints where the plugin stands after a restart, as one block: its status, then every problem. */
function printStatus(pluginName: string, plugin: PluginStatus, output: CommandOutput): void {
  output.out(`Plugin ${pluginName}: ${plugin.status}`);
  for (const problem of plugin.problems) output.out(`  ${problem}`);
}

/**
 * The reload loop's step after each rebuild: restarts what the newly built folder needs, compared
 * with the one last loaded from `builtFolder`, waits for it to be healthy, runs the set-up again
 * (so a new scope is approved and a new required setting named) and prints the plugin's status.
 * A failed build restarts nothing, so the last good version keeps running; the next good one says
 * it's fixed. A renamed plugin restarts nothing and keeps saying so until it is named back.
 */
async function reloader(
  builtFolder: string,
  pluginName: string,
  output: CommandOutput,
  compose: (...args: string[]) => Promise<boolean>,
  setUp: () => ReturnType<typeof setUpDev>,
): Promise<AfterRebuild> {
  let loaded = await readLoadedFolder(builtFolder);
  let broken = false;
  return async (result) => {
    if (!result.ok) {
      broken = true;
      return;
    }
    if (broken) output.out('Fixed, reloading…');
    broken = false;
    const next = await readLoadedFolder(result.builtFolder);
    const { restart, warnings, uiChanged } = reloadDecision(loaded, next);
    for (const warning of warnings) output.out(warning);
    if (restart === 'none') return;
    const { services, line } = restarts[restart];
    output.out(line);
    const start = performance.now();
    if (!(await compose('restart', ...services))) return;
    if (!(await compose('up', '--detach', '--wait', '--no-recreate', ...services))) return;
    loaded = next;
    const setUpDone = await setUp();
    output.out(`Ready in ${secondsSince(start)}`);
    if (setUpDone.ok) printStatus(pluginName, setUpDone.plugin, output);
    else output.err(setUpDone.detail);
    if (uiChanged) output.out('UI changed: refresh your browser.');
  };
}

/** How long to wait before following the logs again after Docker stopped following them. */
const followAgainMs = 1000;

/**
 * Shows the api's and the worker's log lines from `since` on through the log filter until `stop`
 * fires. Docker can stop following when both restart at once, so it is followed again from then.
 */
async function followLogs(
  compose: (args: string[], line: (text: string) => void) => ReturnType<Docker>,
  filter: LogFilter,
  output: CommandOutput,
  stop: AbortSignal,
  since: Date,
): Promise<void> {
  for (let from = since; !stop.aborted; from = new Date()) {
    const followed = await compose(
      ['logs', '--follow', '--no-color', '--since', from.toISOString(), 'api', 'worker'],
      (text) => {
        const shown = shownLogLine(text, filter);
        if (shown !== undefined) output.out(shown);
      },
    );
    // A follow stopped by Ctrl+C ends with 0, so this is Docker's own failure.
    if (followed.exitCode !== 0) {
      output.err(`Can't show the api's and the worker's logs: ${followed.stderr.trim()}`);
      return;
    }
    await wait(followAgainMs, undefined, { signal: stop }).catch(() => undefined);
  }
}

/** Resolves once `stop` fires, keeping the process running until then. */
function stopped(stop: AbortSignal): Promise<void> {
  if (stop.aborted) return Promise.resolve();
  const keepRunning = setInterval(() => undefined, 60_000);
  return new Promise((resolve) => {
    stop.addEventListener(
      'abort',
      () => {
        clearInterval(keepRunning);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * `paperstack dev`: builds the plugin project at `folder` and runs a full local PaperStack around
 * it from the published images until `stop` fires (Ctrl+C), then stops it keeping the data.
 * Answers the exit code.
 */
export async function runDev(
  options: DevOptions,
  output: CommandOutput,
  { folder, docker, stop }: DevSurroundings,
): Promise<number> {
  const project = await readPluginProject(folder);
  const problem = versionProblem(await installedSdkVersion(folder));
  if (problem !== undefined) {
    output.err(problem);
    return 1;
  }
  // The SDK's version, which is this package's.
  const version = devPackageVersion;

  const composeFile = join(folder, '.paperstack', 'compose.yaml');
  await mkdir(join(folder, '.paperstack'), { recursive: true });
  await writeFile(
    composeFile,
    devComposeFile({
      pluginName: project.pluginName,
      version,
      port: options.port,
      mailPort: options.mailPort,
    }),
  );
  const compose = async (...args: string[]) => {
    const result = await docker(['compose', '--file', composeFile, ...args]);
    if (result.exitCode !== 0) output.err(result.stderr.trimEnd());
    return result.exitCode === 0;
  };

  // A run whose terminal was killed leaves its containers holding the ports: replace them.
  const left = await docker(['compose', '--file', composeFile, 'ps', '--quiet']);
  if (left.exitCode !== 0) {
    output.err(left.stderr.trimEnd());
    return 1;
  }
  if (left.stdout.trim() !== '' && !(await compose('down'))) return 1;

  for (const [port, flag] of [
    [options.port, '--port'],
    [options.mailPort, '--mail-port'],
  ] as const) {
    if (!(await portIsFree(port))) {
      output.err(`Port ${String(port)} is taken: choose another with ${flag} <n>.`);
      return 1;
    }
  }

  const built = await buildPlugin(folder);
  if (!built.ok) {
    output.err(built.errors.trimEnd());
    return 1;
  }
  printManifestWarnings(built.project, output);
  if (options.fresh && !(await compose('down', '--volumes'))) return 1;

  output.out(`Starting PaperStack ${version}…`);
  // The logs shown start here, so what the plugin and PaperStack say while starting isn't lost.
  const startedAt = new Date();
  const up = await docker(['compose', '--file', composeFile, 'up', '--detach', '--wait']);
  if (up.exitCode !== 0) {
    // Takes away what did start; what Docker says about it adds nothing to why the start failed.
    await docker(['compose', '--file', composeFile, 'down']);
    output.err(
      unpublished.test(up.stderr)
        ? `PaperStack ${version} isn't published: Docker can't find ${apiImage(version)}. ` +
            'paperstack dev runs only published PaperStack versions.'
        : up.stderr.trimEnd(),
    );
    return 1;
  }

  const web = localAddress(options.port);
  const setUpPlugin = () =>
    setUpDev(
      (args, input) =>
        docker(
          ['compose', '--file', composeFile, 'exec', '-T', 'api', 'paperstack', ...args],
          input,
        ),
      project.pluginName,
      `${web}/settings/plugins`,
      output,
    );
  // Ctrl+C pressed while starting: nothing left to set up.
  const setUp = stop.aborted ? undefined : await setUpPlugin();
  if (setUp?.ok === false) {
    output.err(setUp.detail);
    await compose('down');
    return 1;
  }

  // Watching starts after set-up and before the ready block, so no save made once it shows is missed.
  const afterRebuild = await reloader(
    built.builtFolder,
    project.pluginName,
    output,
    compose,
    setUpPlugin,
  );
  if (setUp !== undefined && !stop.aborted) {
    watchPlugin(folder, output, stop, afterRebuild);
    const { status, problems } = setUp.plugin;
    output.out(`PaperStack ${version} is running`);
    output.out(`  Plugin:  ${project.pluginName} (${status})`);
    for (const problem of problems) output.out(`           ${problem}`);
    output.out(`  Web:     ${web}`);
    output.out(`  Sign in: ${devSignIn.email} / ${devSignIn.password}`);
    output.out(`  Mail:    ${localAddress(options.mailPort)}`);
    output.out('Press Ctrl+C to stop');
    void followLogs(
      (args, line) =>
        docker(['compose', '--file', composeFile, ...args], undefined, { line, stop }),
      { pluginName: project.pluginName, verbose: options.verbose },
      output,
      stop,
      startedAt,
    );
  }
  await stopped(stop);
  output.out('Stopping…');
  return (await compose('down')) ? 0 : 1;
}
