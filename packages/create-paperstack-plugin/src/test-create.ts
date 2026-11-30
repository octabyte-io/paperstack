// Runs the scaffold in-process for tests: from a new empty working folder, with nobody at the
// keyboard (or someone typing given lines) and a recording stand-in for the process runner, which
// runs nothing.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach } from 'vitest';
import { createPlugin } from './create-plugin.js';
import type { ProcessResult, RunProcess } from './processes.js';

const workingFolders: string[] = [];

afterEach(async () => {
  await Promise.all(
    workingFolders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

export async function newWorkingFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'create-paperstack-plugin-'));
  workingFolders.push(folder);
  return folder;
}

/** A command the scaffold ran: its words, and the folder it ran in, from the working folder. */
interface RanCommand {
  readonly command: string;
  readonly folder: string;
}

/**
 * What the stand-in answers for a command (`git init`) or every command of a program (`git`): a
 * finished run with that exit code (and output), or `missing` for a program that isn't installed.
 * Unlisted commands finish with exit code 0 and no output.
 */
type Answers = Record<string, number | { exitCode: number; output: string } | 'missing'>;

export interface CreateOptions {
  readonly workingFolder?: string;
  readonly nodeVersion?: string;
  readonly variables?: NodeJS.ProcessEnv;
  readonly answers?: Answers;
  /**
   * Someone is at the keyboard typing these lines, in order, to the questions asked (each question
   * is recorded on `err`); left out, nobody is.
   */
  readonly typed?: readonly string[];
}

/**
 * Runs `create-paperstack-plugin <args>` and answers the exit code, what it printed and every
 * command it ran, in order.
 */
export async function create(args: string[], options: CreateOptions = {}) {
  const workingFolder = options.workingFolder ?? (await newWorkingFolder());
  const out: string[] = [];
  const err: string[] = [];
  const ran: RanCommand[] = [];
  const typed = [...(options.typed ?? [])];
  const ask = (question: string) => {
    err.push(question);
    const line = typed.shift();
    if (line === undefined) throw new Error(`Nothing typed in answer to: ${question}`);
    return Promise.resolve(line);
  };
  const run: RunProcess = (program, programArgs, { folder }) => {
    const command = [program, ...programArgs].join(' ');
    ran.push({ command, folder: relative(workingFolder, folder) });
    const answer = options.answers?.[command] ?? options.answers?.[program] ?? 0;
    const result: ProcessResult =
      answer === 'missing'
        ? { ran: false }
        : typeof answer === 'number'
          ? { ran: true, exitCode: answer, output: '' }
          : { ran: true, ...answer };
    return Promise.resolve(result);
  };
  const code = await createPlugin(
    args,
    {
      variables: options.variables ?? {},
      nodeVersion: options.nodeVersion ?? '24.7.0',
      workingFolder,
      run,
    },
    { attached: options.typed !== undefined, ask },
    { out: (line) => out.push(line), err: (line) => err.push(line) },
  );
  return {
    code,
    out: out.join('\n'),
    err: err.join('\n'),
    workingFolder,
    commands: ran.map(({ command }) => command),
    ran,
  };
}

export const readJson = async (path: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
