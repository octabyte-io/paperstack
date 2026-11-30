import {
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
  spawn,
  type StdioOptions,
} from 'node:child_process';

/**
 * Why a process run on a file (a thumbnail, a file text) can never do its work: a lasting failure,
 * never tried again.
 */
export class LastingFailure extends Error {}

/** The most memory a process run on a file takes, in MB, for thumbnails and file texts alike. */
export const ownProcessMemoryCapMb = 512;

/** The limits a reader runs within, chosen by its caller. */
export interface OwnProcessLimits {
  /** How long the reader may take before it is stopped, with the programs it runs. */
  timeLimitMs: number;
  /** The most memory the reader's process may take, in MB. */
  memoryCapMb: number;
  /** The most output kept; once the reader writes more, it is stopped and its output is cut here. */
  outputCapBytes: number;
}

/** One reader to run: a plain JavaScript file Node runs as it is, and what it is given. */
export interface OwnProcessRun {
  /** The reader's absolute path. */
  script: string;
  /** Its arguments. */
  args: readonly string[];
  /** The file, sent on its stdin. */
  file: Buffer;
  limits: OwnProcessLimits;
}

/** What the reader wrote to stdout, and whether it was cut at the output cap. */
export interface OwnProcessOutput {
  output: Buffer;
  cut: boolean;
}

/** How to start a process of its own: a plain JavaScript file Node runs as it is. */
export interface OwnProcessStart {
  /** The script's absolute path. */
  script: string;
  /** Its arguments. */
  args: readonly string[];
  /** The most memory the process may take, in MB, with the programs it runs. */
  memoryCapMb: number;
  /** Its stdin, stdout, stderr and any more channels, as `spawn` takes them. */
  stdio: StdioOptions;
  /**
   * Its whole environment (an empty one leaves only what Node itself sets up for its channel and
   * clears again at start); this process's own when left out.
   */
  env?: NodeJS.ProcessEnv;
}

/** A started process of its own, and the way to stop it with the programs it runs. */
export interface OwnProcess {
  readonly child: ChildProcess;
  /** Stops the process and every program it runs at once; does nothing once they ended. */
  stop: () => void;
}

/**
 * Starts `script` in a process of its own, in a process group of its own, so a stop reaches the
 * programs it runs too. The operating system caps its memory: native memory, such as sharp's,
 * would slip past a Node heap limit alone, and programs it runs, such as Poppler's, share the cap.
 */
export function startOwnProcess({
  script,
  args,
  memoryCapMb,
  stdio,
  env,
}: OwnProcessStart): OwnProcess {
  // `ulimit -d` caps the memory the process may take; `--jitless` keeps V8 from reserving a range
  // for compiled code, which counts against that cap. The shell's own `PWD` is not passed on.
  const child = spawn(
    '/bin/sh',
    [
      '-c',
      `ulimit -d ${String(memoryCapMb * 1024)} && unset PWD && exec "$0" --jitless --no-warnings "$@"`,
      process.execPath,
      script,
      ...args,
    ],
    { stdio, detached: true, ...(env && { env }) },
  );
  return {
    child,
    stop: () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // The group already ended on its own.
      }
    },
  };
}

/**
 * Runs a reader in a process of its own:the file goes in on stdin, and what it writes to stdout
 * comes back once it exits with 0. The operating system caps its memory (native memory, such as
 * sharp's, would slip past a Node heap limit alone; programs it runs, such as Poppler's, share the
 * cap), and it is stopped, with those programs, once it has taken the time limit. Writing more than
 * the output cap is not a failure: the reader is stopped and what it wrote so far comes back, marked
 * as cut.
 *
 * A file the reader can't handle (it exits with another code), a stop at the time limit, or a crash
 * (the memory cap) rejects with a {@link LastingFailure}; the calling process never runs out of
 * memory. Failing to start at all rejects with the plain error, so the caller tries again.
 */
export function runInOwnProcess({
  script,
  args,
  file,
  limits,
}: OwnProcessRun): Promise<OwnProcessOutput> {
  const { timeLimitMs, memoryCapMb, outputCapBytes } = limits;
  return new Promise((resolve, reject) => {
    const started = startOwnProcess({
      script,
      args,
      memoryCapMb,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const child = started.child as ChildProcessWithoutNullStreams;
    const stopGroup = started.stop;
    let stopped = false;
    const timer = setTimeout(() => {
      stopped = true;
      stopGroup();
    }, timeLimitMs);
    const output: Buffer[] = [];
    let outputSize = 0;
    let cut = false;
    const errors: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => {
      if (cut) return;
      const room = outputCapBytes - outputSize;
      output.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
      outputSize += Math.min(chunk.length, room);
      if (chunk.length > room) {
        cut = true;
        clearTimeout(timer);
        stopGroup();
      }
    });
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    // Could not start at all: not the file's fault, so it is tried again.
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const message = Buffer.concat(errors).toString().trim();
      if (cut) {
        resolve({ output: Buffer.concat(output), cut });
      } else if (stopped) {
        reject(
          new LastingFailure(
            `It took longer than ${String(timeLimitMs / 1000)} seconds, so it was stopped.`,
          ),
        );
      } else if (code === 0) {
        resolve({ output: Buffer.concat(output), cut });
      } else if (signal !== null || /out of memory/i.test(message)) {
        reject(
          new LastingFailure(
            `It needed more than its ${String(memoryCapMb)} MB of memory. ${message}`.trim(),
          ),
        );
      } else {
        reject(new LastingFailure(message || `The reader exited with ${String(code)}.`));
      }
    });
    // The reader may stop before reading the whole file; how it exits says why.
    child.stdin.on('error', () => undefined);
    child.stdin.end(file);
  });
}
