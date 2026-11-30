// The one place the scaffold starts other programs (the install tool and git), so tests can put a
// recording stand-in here instead.
import { spawn } from 'node:child_process';

/** How a program run went: not run at all (it isn't installed), or finished with an exit code. */
export type ProcessResult =
  | { readonly ran: false }
  | {
      readonly ran: true;
      readonly exitCode: number;
      /** What it printed, both streams together; empty when it was shown instead. */
      readonly output: string;
    };

interface RunOptions {
  /** The folder it runs in. */
  readonly folder: string;
  /** Show what it prints straight in the terminal (as an install's progress) instead of keeping it. */
  readonly shown?: boolean;
}

/** Runs `program` with `args` and waits for it to finish. */
export type RunProcess = (
  program: string,
  args: readonly string[],
  options: RunOptions,
) => Promise<ProcessResult>;

export const runProcess: RunProcess = (program, args, { folder, shown = false }) =>
  new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd: folder,
      stdio: shown ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const keep = (chunk: Buffer) => (output += chunk.toString('utf8'));
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') resolve({ ran: false });
      else reject(error);
    });
    child.on('close', (exitCode) => {
      resolve({ ran: true, exitCode: exitCode ?? 1, output });
    });
  });
