// What the scaffold does once the files are written: install the packages, make a git project with
// one first commit, and say what to run next. No step can fail the scaffold or lose its files: a
// step that can't be done prints one line and the scaffold goes on.
import type { RunProcess } from './processes.js';

/** The package tool that started the scaffold, in its own commands. */
export interface PackageTool {
  readonly program: 'npm' | 'pnpm' | 'yarn';
  readonly install: string;
  readonly dev: string;
}

const npm: PackageTool = { program: 'npm', install: 'npm install', dev: 'npm run dev' };
const tools: readonly PackageTool[] = [
  npm,
  { program: 'pnpm', install: 'pnpm install', dev: 'pnpm dev' },
  { program: 'yarn', install: 'yarn install', dev: 'yarn dev' },
];

/**
 * The tool named first in `npm_config_user_agent` (which npm, pnpm and yarn set, such as
 * `pnpm/10.18.0 npm/? node/v24.7.0 linux x64`), or npm for anything else.
 */
export function packageToolOf(variables: NodeJS.ProcessEnv): PackageTool {
  const [named] = (variables.npm_config_user_agent ?? '').split('/');
  return tools.find((tool) => tool.program === named) ?? npm;
}

/** Where the project is, for the steps to say and run. */
export interface ProjectPlace {
  readonly folder: string;
  /** The folder as the person typed it, quoted when it has a space, to show and to `cd` into. */
  readonly shown: string;
  /** Whether it is the folder the scaffold was started from (so there is nothing to `cd` into). */
  readonly current: boolean;
}

export interface StepContext {
  readonly place: ProjectPlace;
  readonly run: RunProcess;
  readonly say: (line: string) => void;
}

const named = (place: ProjectPlace) => (place.current ? 'the current folder' : place.shown);

/** Installs the project's packages with `tool`, showing its progress; answers whether it worked. */
export async function installPackages(tool: PackageTool, context: StepContext): Promise<boolean> {
  const { place, run, say } = context;
  say(`Installing the packages with ${tool.program}…`);
  const [, ...args] = tool.install.split(' ');
  const result = await run(tool.program, args, { folder: place.folder, shown: true });
  if (result.ran && result.exitCode === 0) return true;
  say(`The install didn’t work. Run \`${tool.install}\` in ${named(place)}.`);
  return false;
}

const firstCommitMessage = 'Created with create-paperstack-plugin';

/** Makes the folder a git project with one first commit of every file, unless it can't be done. */
export async function makeGitProject({ place, run, say }: StepContext): Promise<void> {
  const git = (...args: string[]) => run('git', args, { folder: place.folder });
  const inside = await git('rev-parse', '--is-inside-work-tree');
  if (!inside.ran) {
    say('git isn’t installed, so no git project was made.');
    return;
  }
  if (inside.exitCode === 0 && inside.output.trim() === 'true') {
    say(`No new git project was made: ${named(place)} is inside one already.`);
    return;
  }
  for (const args of [['init'], ['add', '--all'], ['commit', '--message', firstCommitMessage]]) {
    const result = await git(...args);
    if (!result.ran || result.exitCode !== 0) {
      say(
        'git couldn’t make the first commit (does it know your name and email?), so the files are left uncommitted.',
      );
      return;
    }
  }
  say('Made a git project with the first commit.');
}

/** What to run next: go into the folder, install when that wasn't done, and start `dev`. */
export function nextSteps(tool: PackageTool, place: ProjectPlace, installed: boolean): string[] {
  return [
    '',
    'Next:',
    ...(place.current ? [] : [`  cd ${place.shown}`]),
    ...(installed ? [] : [`  ${tool.install}`]),
    `  ${tool.dev}`,
  ];
}
