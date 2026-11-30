import { Readable, Writable } from 'node:stream';
import type { StorageProvider } from '@paperstack/storage';
import { runPaperstack } from '../cli/paperstack.js';
import type { Terminal } from '../cli/command.js';

/** An answer that presses Ctrl+C at its question instead of typing. */
export const ctrlC = Symbol('Ctrl+C');

/** How the fake terminal behaves: attached or not, the answers typed, what standard input holds. */
interface FakeTerminalSetup {
  /** Whether someone is at a terminal to answer questions (default: no, as in a script). */
  attached?: boolean;
  /**
   * The answers typed, in order, to the questions asked (plain or hidden), or `ctrlC`; a function
   * is called while its question is open (for something else changing meanwhile) and answers what
   * is typed.
   */
  answers?: (string | typeof ctrlC | (() => Promise<string>))[];
  /** What standard input holds (default: nothing), or its bytes as they come. */
  stdin?: string | Buffer | AsyncIterable<Buffer>;
  /** Fires as Ctrl+C would. */
  interrupt?: AbortSignal;
  /** In place of the storage the settings name, for a command working on it directly. */
  storage?: StorageProvider;
  /** The queue keys' prefix of the test api the command works beside. */
  queuePrefix?: string;
  /** The free room on the backups folder's disk, in bytes, in place of the disk's own. */
  backupsRoom?: number;
}

/**
 * What one run of the command did: its exit code, the lines printed on each output (a live line
 * at a terminal counted as printed on the error output), and the bytes written to standard output
 * as bytes, if any.
 */
interface CommandRun {
  code: number;
  out: string[];
  err: string[];
  outBytes?: Buffer;
}

/**
 * Runs `paperstack` with `args` and `env` in-process, on a fake terminal set up by `setup`, and
 * answers its exit code and what it printed, line by line, on standard output and standard error.
 */
export async function runCommand(
  args: string[],
  env: NodeJS.ProcessEnv,
  setup: FakeTerminalSetup = {},
): Promise<CommandRun> {
  const out: string[] = [];
  const err: string[] = [];
  const chunks: Buffer[] = [];
  const outBytes = new Writable({
    write: (chunk: Buffer, _encoding, done) => {
      chunks.push(chunk);
      done();
    },
  });
  const answers = [...(setup.answers ?? [])];
  const stdin =
    typeof setup.stdin === 'string' ? Buffer.from(setup.stdin) : (setup.stdin ?? Buffer.alloc(0));
  // Ctrl+C fires `interrupted`, from `setup.interrupt` or from a `ctrlC` answer.
  const interrupt = new AbortController();
  if (setup.interrupt?.aborted) interrupt.abort();
  setup.interrupt?.addEventListener(
    'abort',
    () => {
      interrupt.abort();
    },
    { once: true },
  );
  const answer = (question: string) => {
    err.push(question);
    const typed = answers.shift();
    if (typed === undefined) throw new Error(`Nothing typed in answer to: ${question}`);
    if (typeof typed === 'function') return typed();
    if (typed !== ctrlC) return Promise.resolve(typed);
    // The question is left open, as a person pressing Ctrl+C leaves it.
    interrupt.abort();
    return new Promise<string>(() => undefined);
  };
  const terminal: Terminal = {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    attached: setup.attached ?? false,
    outBytes: () => outBytes,
    ...(setup.attached === true && { status: (line: string) => err.push(line) }),
    ask: answer,
    askHidden: answer,
    readStdin: () => Promise.resolve(Buffer.isBuffer(stdin) ? stdin.toString('utf8') : ''),
    stdinBytes: () => (Buffer.isBuffer(stdin) ? Readable.from([stdin]) : stdin),
    interrupted: interrupt.signal,
  };
  const code = await runPaperstack(args, env, terminal, {
    storage: setup.storage,
    queuePrefix: setup.queuePrefix,
    backupsRoom: setup.backupsRoom,
  });
  return { code, out, err, ...(chunks.length > 0 && { outBytes: Buffer.concat(chunks) }) };
}
