// `create-paperstack-plugin`: writes a starter plugin project, installs it and makes its first git
// commit. Answers come from the folder argument and the flags; with someone at the keyboard (and no
// `--yes`) it asks only for what they leave out, and helps fix a plugin name that breaks the rule.
import { readdir, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  installPackages,
  makeGitProject,
  nextSteps,
  packageToolOf,
  type ProjectPlace,
} from './finish-project.js';
import { fixedPluginName, isPluginName, nameRule, suggestedDisplayName } from './plugin-name.js';
import type { RunProcess } from './processes.js';
import { scaffoldVersion, writeProject } from './write-project.js';

/** Where the command prints, one line at a time. */
export interface CommandOutput {
  out: (line: string) => void;
  err: (line: string) => void;
}

/** What the command runs in. */
export interface CommandEnvironment {
  /** The environment variables. */
  readonly variables: NodeJS.ProcessEnv;
  /** The version of Node it runs on, such as `24.7.0`. */
  readonly nodeVersion: string;
  /** The folder it was started from, which a relative folder argument is read against. */
  readonly workingFolder: string;
  /** Runs another program (the install tool, git). */
  readonly run: RunProcess;
}

/** The keyboard of whoever ran the command: `attached` when someone is there to answer. */
export interface Keyboard {
  readonly attached: boolean;
  /** Asks `question` and answers the line typed. */
  readonly ask: (question: string) => Promise<string>;
}

const lowestNode = 24;

const usage = [
  'Usage: create-paperstack-plugin [folder] [options]',
  '',
  'Writes a starter PaperStack plugin project into folder, which must be missing or empty.',
  'The plugin is named after the folder’s last part; "." is the current folder.',
  'With no folder, it asks for the plugin name and makes a folder of that name.',
  '',
  'Options:',
  '  --name <name>          the plugin name, instead of the folder’s',
  '  --display-name <text>  the name people see (default: the name, title-cased)',
  '  -y, --yes              take every suggestion and ask nothing',
  '  --no-install           don’t install the project’s packages',
  '  --no-git               don’t make a git project',
  '  --help                 show this help',
  '  --version              show the PaperStack version it makes projects for',
];

/** A problem that stops the command, with the lines to print and the exit code. */
class Stop extends Error {
  constructor(
    readonly lines: string[],
    readonly code = 1,
  ) {
    super(lines.join('\n'));
  }
}

/** Stops on a Node older than PaperStack plugins need, before anything else runs. */
function refuseOldNode(nodeVersion: string): void {
  const [nodeMajor = '0'] = nodeVersion.split('.');
  if (Number(nodeMajor) < lowestNode) {
    throw new Stop([
      `PaperStack plugins need Node ${String(lowestNode)} or later; this is Node ${nodeVersion}.`,
    ]);
  }
}

function readArguments(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      allowNegative: true,
      options: {
        name: { type: 'string' },
        'display-name': { type: 'string' },
        yes: { type: 'boolean', short: 'y' },
        install: { type: 'boolean' },
        git: { type: 'boolean' },
        help: { type: 'boolean' },
        version: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new Stop([(error as Error).message, '', ...usage], 2);
  }
}

/**
 * The answers the folder argument and the flags give, with what they leave out asked for when
 * someone is at the keyboard and there is no `--yes` (and otherwise suggested), checking the
 * folder, then the name.
 */
async function answersOf(
  { values, positionals }: ReturnType<typeof readArguments>,
  environment: CommandEnvironment,
  keyboard: Keyboard,
  output: CommandOutput,
) {
  if (positionals.length > 1) throw new Stop(['Give one folder at most.', '', ...usage], 2);
  const asking = keyboard.attached && values.yes !== true;
  const [folderArgument = values.name ?? (asking ? await askName(keyboard) : undefined)] =
    positionals;
  if (folderArgument === undefined) {
    throw new Stop([
      'The plugin name is missing. Give the folder to make, such as: create-paperstack-plugin my-plugin',
      'Run create-paperstack-plugin --help to see every option.',
    ]);
  }
  const folder = resolve(environment.workingFolder, folderArgument);
  await refuseFilledFolder(folder, folderArgument);
  const nameGiven = values.name ?? basename(folder);
  const name =
    asking && values.name === undefined
      ? await askUntilValid(nameGiven, keyboard, output)
      : nameGiven;
  if (!isPluginName(name)) throw new Stop(nameProblem(name));
  const offered = suggestedDisplayName(name);
  const displayName =
    values['display-name'] ??
    (asking ? await askOffering(keyboard, 'Display name', offered) : offered);
  if (displayName.trim() === '') throw new Stop(['The display name can’t be empty.']);
  return { folder, typedFolder: folderArgument, name, displayName };
}

/** Asks for the plugin name, offering `offered` (which Enter keeps), until something is typed. */
async function askName(keyboard: Keyboard, offered?: string): Promise<string> {
  if (offered !== undefined) return askOffering(keyboard, 'Plugin name', offered);
  for (;;) {
    const typed = (await keyboard.ask('Plugin name: ')).trim();
    if (typed !== '') return typed;
  }
}

/**
 * `name` when it follows the rule; otherwise the rule in one line, then the plugin name asked for,
 * offering the fixed name, until what is typed follows the rule.
 */
async function askUntilValid(
  name: string,
  keyboard: Keyboard,
  output: CommandOutput,
): Promise<string> {
  let candidate = name;
  while (!isPluginName(candidate)) {
    output.err(brokenRule(candidate));
    candidate = await askName(keyboard, fixedPluginName(candidate));
  }
  return candidate;
}

/** Asks for `what`, offering `offered`, which Enter keeps. */
async function askOffering(keyboard: Keyboard, what: string, offered: string): Promise<string> {
  const typed = (await keyboard.ask(`${what} (${offered}): `)).trim();
  return typed === '' ? offered : typed;
}

async function refuseFilledFolder(folder: string, shown: string): Promise<void> {
  const found = await stat(folder).catch(() => undefined);
  if (found === undefined) return;
  if (!found.isDirectory() || (await readdir(folder)).length > 0) {
    throw new Stop([`${shown} isn’t empty. Choose a new folder or an empty one.`]);
  }
}

/** That `name` breaks the name rule, and the rule, in one line. */
function brokenRule(name: string): string {
  return `"${name}" can’t be a plugin name. ${nameRule}`;
}

function nameProblem(name: string): string[] {
  const fixed = fixedPluginName(name);
  return [
    brokenRule(name),
    ...(fixed === undefined ? [] : [`Use --name ${fixed} to name it ${fixed}.`]),
  ];
}

/** Where the project is, shown as it was typed (quoted when it has a space). */
function placeOf(folder: string, typedFolder: string, workingFolder: string): ProjectPlace {
  const shown = /\s/u.test(typedFolder) ? JSON.stringify(typedFolder) : typedFolder;
  return { folder, shown, current: folder === workingFolder };
}

/** Installs, makes the git project and prints the next steps, each unless its flag says not to. */
async function finishProject(
  place: ProjectPlace,
  { values }: ReturnType<typeof readArguments>,
  environment: CommandEnvironment,
  output: CommandOutput,
): Promise<void> {
  const tool = packageToolOf(environment.variables);
  const context = { place, run: environment.run, say: output.out };
  const installed = values.install !== false && (await installPackages(tool, context));
  if (values.git !== false) await makeGitProject(context);
  for (const line of nextSteps(tool, place, installed)) output.out(line);
}

/**
 * Runs `create-paperstack-plugin` with the command-line arguments `args` (after the program's
 * name) in `environment`, asking whoever is at `keyboard`, printing to `output`, and answers the
 * exit code: 0 when it worked, 1 when it stopped, 2 when it was called the wrong way. The Node
 * version is checked first of all, and every check runs before any file is written.
 */
export async function createPlugin(
  args: string[],
  environment: CommandEnvironment,
  keyboard: Keyboard,
  output: CommandOutput,
): Promise<number> {
  try {
    refuseOldNode(environment.nodeVersion);
    const read = readArguments(args);
    if (read.values.help === true) {
      for (const line of usage) output.out(line);
      return 0;
    }
    if (read.values.version === true) {
      output.out(await scaffoldVersion());
      return 0;
    }
    const answers = await answersOf(read, environment, keyboard, output);
    await writeProject(answers.folder, answers);
    output.out(`Made the plugin ${answers.name} in ${answers.folder}.`);
    const place = placeOf(answers.folder, answers.typedFolder, environment.workingFolder);
    await finishProject(place, read, environment, output);
    return 0;
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    for (const line of error.lines) output.err(line);
    return error.code;
  }
}
