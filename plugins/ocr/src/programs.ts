// The system programs OCR runs (`tesseract`, libvips' `vipsthumbnail`, `vips` and `vipsheader`,
// and Poppler's `pdfinfo`, `pdftotext` and `pdftoppm`): found only in fixed folders, never
// through `PATH`, and run with no shell. The image goes in on standard input (from memory, or
// streamed from a file OCR made) or, where a program needs a file (a TIFF's pages, a PDF), by the
// name of a temp file OCR made; the answer comes back on standard output or in another temp file.
// No name a person chose is ever on the command line. Each program gets a memory cap of its own,
// the plugin process's (`ulimit -d`, which a program inherits), and stays in its process group,
// so it dies with it.
import { spawn } from 'node:child_process';
import { constants, createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';

/** The programs OCR runs. */
export type ProgramName =
  'tesseract' | 'vipsthumbnail' | 'vips' | 'vipsheader' | 'pdfinfo' | 'pdftotext' | 'pdftoppm';

/** Where each program may be: Alpine and Debian (the image and Linux), then Homebrew (a Mac). */
const programFolders = ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'];

/** What to install for a missing program, on Alpine (the image), Debian and a Mac. */
export const installHint =
  'apk add tesseract-ocr tesseract-ocr-data-eng vips-tools poppler-utils, apt install tesseract-ocr tesseract-ocr-eng libvips-tools poppler-utils, or brew install tesseract vips poppler';

/** A program OCR needs isn't installed, or lacks what it needs: trying again can't help. */
export class MissingProgram extends Error {
  constructor(message: string) {
    super(`${message}. Install it with: ${installHint}.`);
    this.name = 'MissingProgram';
  }
}

/** The fixed path of program `name`, from the first of `folders` that holds it. */
export async function programPath(
  name: ProgramName,
  folders: readonly string[] = programFolders,
): Promise<string> {
  for (const folder of folders) {
    const path = join(folder, name);
    try {
      await access(path, constants.X_OK);
      return path;
    } catch {
      // Not in this folder: look in the next.
    }
  }
  throw new MissingProgram(`${name} was not found in ${folders.join(', ')}`);
}

/** How a program run ended, when it ended by itself. */
export interface ProgramExit {
  /** Its exit code; null when a signal ended it, as a crash does. */
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: Buffer;
  readonly stderr: string;
}

/** The most a program may print before it is stopped: more than any prepared image or text. */
const mostOutputBytes = 256 * 1024 * 1024;

/** How a program ended with an exit code of its own other than 0: it said it couldn't do it. */
export type ProgramRefusal = ProgramExit & { readonly code: number };

/**
 * Runs program `name` with `args` (fixed words and the names of temp files OCR made) and nothing
 * on its standard input, and answers what it printed once it ended well. When it ends with an
 * error code of its own, throws what `refused` makes of it; a crash (a signal ended it) or
 * `signal` is thrown as a plain error, to be tried again.
 */
export async function runFileProgram(
  name: ProgramName,
  args: readonly string[],
  signal: AbortSignal,
  refused: (exit: ProgramRefusal) => Error,
): Promise<Buffer> {
  const exit = await runProgram(await programPath(name), args, new Uint8Array(), signal);
  if (exit.code === 0) return exit.stdout;
  if (exit.code === null) throw new Error(`${name} stopped with ${String(exit.signal)}`);
  throw refused({ ...exit, code: exit.code });
}

/** What a program reads on its standard input: bytes, or the file at a path OCR made, streamed. */
export type ProgramInput = Uint8Array | { readonly file: string };

/**
 * Runs `path` with `args` (fixed words, and at most the names of temp files OCR made), `input` on its standard input and only
 * `OMP_THREAD_LIMIT=1` in its environment (one thread: OCR shares a small server), and answers how
 * it ended. When `signal` fires the program is killed and this rejects with the signal's reason.
 */
export function runProgram(
  path: string,
  args: readonly string[],
  input: ProgramInput,
  signal: AbortSignal,
): Promise<ProgramExit> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn(path, args, {
      env: { OMP_THREAD_LIMIT: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });
    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = '';
    const stop = () => {
      child.kill('SIGKILL');
    };
    signal.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > mostOutputBytes) stop();
      else stdout.push(chunk);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 4_000) stderr += chunk;
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      signal.removeEventListener('abort', stop);
      reject(error.code === 'ENOENT' ? new MissingProgram(`${path} was not found`) : error);
    });
    child.on('close', (code, exitSignal) => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) {
        reject(signal.reason as Error);
        return;
      }
      resolve({ code, signal: exitSignal, stdout: Buffer.concat(stdout), stderr: stderr.trim() });
    });
    // A program may stop reading early (say, at a broken header); how it exits says why.
    child.stdin.on('error', () => undefined);
    // Told apart by shape, not class: under jsdom (the OCR section's tests) a Buffer isn't an
    // instance of the page's own `Uint8Array`.
    if (ArrayBuffer.isView(input)) {
      child.stdin.end(input);
      return;
    }
    const file = createReadStream(input.file);
    file.on('error', (error) => {
      stop();
      reject(error);
    });
    file.pipe(child.stdin);
  });
}
