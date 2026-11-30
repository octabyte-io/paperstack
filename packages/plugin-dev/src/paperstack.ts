import { relative } from 'node:path';
import { parseArgs } from 'node:util';
import { buildPlugin } from './build-plugin.js';
import { devFlags, devUsage } from './dev-flags.js';
import { type DevOptions, type DevSurroundings, runDev } from './dev.js';
import { runDocker } from './docker.js';
import { NotAPluginProjectError, type PluginProject } from './plugin-project.js';

// `paperstack`, the command of a plugin project, run from the project's root (its `npm run build`).

/** Where the command prints, one line (or one block of compiler output) at a time. */
export interface CommandOutput {
  out: (line: string) => void;
  err: (line: string) => void;
}

const usage = ['Usage: paperstack build', `       ${devUsage}`];

/** Why the command was called the wrong way, said before the usage. */
class WrongCallError extends Error {}

/** A port number given to `flag`, or `fallback` when the flag wasn't given. */
function portFlag(flag: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const port = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(port >= 1 && port <= 65535)) {
    throw new WrongCallError(`${flag} takes a port number from 1 to 65535, not ${value}.`);
  }
  return port;
}

/** `paperstack dev`'s flags, from the arguments after `dev`. */
function devOptions(args: string[]): DevOptions {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: devFlags,
    }));
  } catch (error) {
    throw new WrongCallError((error as Error).message);
  }
  const options = {
    port: portFlag('--port', values.port, 3000),
    mailPort: portFlag('--mail-port', values['mail-port'], 8025),
    fresh: values.fresh ?? false,
    verbose: values.verbose ?? false,
  };
  if (options.port === options.mailPort) {
    throw new WrongCallError('--port and --mail-port need two different ports.');
  }
  return options;
}

/** How long something took since `start` (from `performance.now()`), as "0.4 s". */
export function secondsSince(start: number): string {
  return `${((performance.now() - start) / 1000).toFixed(1)} s`;
}

/** Prints each of the manifest check's warnings about `project` as one line; nothing stops for them. */
export function printManifestWarnings(project: PluginProject, output: CommandOutput): void {
  for (const warning of project.manifestWarnings) output.out(`Warning: ${warning}`);
}

async function runBuild(folder: string, output: CommandOutput): Promise<number> {
  const start = performance.now();
  const result = await buildPlugin(folder);
  if (!result.ok) {
    output.err(result.errors.trimEnd());
    return 1;
  }
  output.out(`Built ${relative(folder, result.builtFolder)} in ${secondsSince(start)}`);
  printManifestWarnings(result.project, output);
  return 0;
}

/**
 * Runs `paperstack` with the command-line arguments `args` (after the program's name) in the
 * plugin project at `surroundings.folder` (by default the current folder), printing to `output`,
 * and answers the exit code: 0 when it worked, 1 when it couldn't, 2 when it was called the wrong
 * way. `env` is the environment it runs in. `paperstack dev` runs Docker through
 * `surroundings.docker` and stops when `surroundings.stop` fires.
 */
export async function runPaperstackCommand(
  args: string[],
  // Not read yet: `paperstack dev` takes its settings from it.
  _env: NodeJS.ProcessEnv,
  output: CommandOutput,
  surroundings: Partial<DevSurroundings> = {},
): Promise<number> {
  const folder = surroundings.folder ?? process.cwd();
  const [command, ...rest] = args;
  try {
    if (command === 'build' && rest.length === 0) return await runBuild(folder, output);
    if (command === 'dev') {
      return await runDev(devOptions(rest), output, {
        folder,
        docker: surroundings.docker ?? runDocker,
        stop: surroundings.stop ?? new AbortController().signal,
      });
    }
    throw new WrongCallError();
  } catch (error) {
    if (error instanceof WrongCallError) {
      if (error.message !== '') output.err(error.message);
      for (const line of usage) output.err(line);
      return 2;
    }
    if (!(error instanceof NotAPluginProjectError)) throw error;
    output.err(error.message);
    return 1;
  }
}
