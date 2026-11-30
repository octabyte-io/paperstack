// The entry point of `paperstack` in the api image (see `paperstack.ts`): it wires the command's
// terminal to the real process. Questions go to standard error, so standard output holds results.
import { Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';
import { runPaperstack } from './paperstack.js';

// Ctrl+C stops a command waiting on the api, which then says what happens on the server, and
// cancels an open question (exit code 1 either way). One stuck elsewhere is ended a moment later,
// unless it stops by itself (restore, which can't stop while it swaps the install in; export,
// which a second Ctrl+C ends at once while it is cancelling).
const interrupt = new AbortController();
let stopsByItself = false;
let quitsOnSecond = false;
// Set by a command holding something open until the process ends (see `Terminal.endsProcess`).
const held = { open: false };
const ctrlC = () => {
  if (interrupt.signal.aborted && quitsOnSecond) process.exit(1);
  interrupt.abort();
  if (!stopsByItself) setTimeout(() => process.exit(1), 1000).unref();
};
process.on('SIGINT', ctrlC);

/** Asks `question` on standard error and answers the line typed, echoed only when `shown`. */
async function question(question: string, shown: boolean): Promise<string> {
  process.stderr.write(question);
  const echo = shown
    ? process.stderr
    : new Writable({
        write: (_chunk, _encoding, done) => {
          done();
        },
      });
  const reader = createInterface({ input: process.stdin, output: echo, terminal: !shown });
  // A hidden question reads keys one by one, so Ctrl+C reaches it rather than the process.
  reader.once('SIGINT', ctrlC);
  try {
    return await reader.question('', { signal: interrupt.signal });
  } finally {
    reader.close();
    if (!shown) process.stderr.write('\n');
  }
}

/** Everything piped into standard input. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Whether a live line is shown at the end of the error output, to be replaced. */
let live = false;
/** Clears the live line, if one is shown, for what comes next. */
const clearLive = () => {
  if (live) process.stderr.write('\r\x1b[2K');
  live = false;
};

const code = await runPaperstack(process.argv.slice(2), process.env, {
  out: (line) => {
    // A result after progress (an export's last line) takes the live line's place too.
    clearLive();
    process.stdout.write(`${line}\n`);
  },
  err: (line) => {
    clearLive();
    process.stderr.write(`${line}\n`);
  },
  outBytes: () => process.stdout,
  status: (line) => {
    clearLive();
    process.stderr.write(line);
    live = true;
  },
  attached: process.stdin.isTTY && process.stderr.isTTY,
  ask: (text) => question(text, true),
  askHidden: (text) => question(text, false),
  readStdin,
  stdinBytes: () => process.stdin as AsyncIterable<Buffer>,
  interrupted: interrupt.signal,
  stopsByItself: (options) => {
    stopsByItself = true;
    quitsOnSecond = options?.quitsOnSecond === true;
  },
  endsProcess: () => {
    held.open = true;
  },
});
// After Ctrl+C, standard input may still be waiting for bytes, which would keep the process open;
// and what a command holds open until its process ends (restore's hold on the api) ends with it,
// only now, so the api restarts once everything was printed (standard output and error are
// written at once on Linux, where the image runs).
if (interrupt.signal.aborted || held.open) process.exit(code);
process.exitCode = code;
