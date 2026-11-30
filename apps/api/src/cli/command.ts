import type { Writable } from 'node:stream';
import type { StorageProvider } from '@paperstack/storage';
import type { Clock } from '../clock/clock.js';
import type { CommandCallShape } from './calls.js';
import type { CommandGroup } from './paperstack.js';

/**
 * The terminal `paperstack` runs on: where it prints, one line at a time (`out` for results, `err`
 * for problems, warnings and questions), whether someone is at it to answer questions, and how it
 * reads what they type or what is piped in.
 */
export interface Terminal {
  out: (line: string) => void;
  err: (line: string) => void;
  /** Whether a person is at a terminal to answer questions; false under cron, CI or a pipe. */
  attached: boolean;
  /** Asks `question` and answers what was typed. */
  ask: (question: string) => Promise<string>;
  /** Asks `question` without showing what is typed, as for a password, and answers it. */
  askHidden: (question: string) => Promise<string>;
  /** Answers everything piped into standard input. */
  readStdin: () => Promise<string>;
  /** Standard input's bytes as they come, for a file piped in (a backup). */
  stdinBytes: () => AsyncIterable<Buffer>;
  /** Standard output for bytes, not lines: a backup streamed with `--output -`. */
  outBytes: () => Writable;
  /**
   * Shows `line` as the live line at the end of the error output, in place of the one shown
   * before (progress on a terminal); the next `err` line takes its place.
   */
  status?: (line: string) => void;
  /** Fires on Ctrl+C: a command waiting on the api stops waiting. */
  interrupted?: AbortSignal;
  /**
   * Says the command stops cleanly by itself on Ctrl+C (or goes on when it can't stop), so the
   * process isn't ended a moment after Ctrl+C as it otherwise is; with `quitsOnSecond`, a second
   * Ctrl+C ends it at once, while it is still stopping.
   */
  stopsByItself?: (options?: { quitsOnSecond?: boolean }) => void;
  /**
   * Takes over `letGo`, what lets go of something the command holds open until its process ends
   * (restore's hold on the api, whose restart would stop a command run in its container): the
   * real terminal ends the process right after the command, which lets go of it. Without this,
   * the command lets go itself once done.
   */
  endsProcess?: (letGo: () => void) => void;
}

/** The address a printed link assumes while `PUBLIC_URL` isn't set: the install's default web port. */
export const defaultPublicUrl = 'http://localhost:3000';

/** What a command gets to run: what it was called with and where it runs. */
export interface CommandCall {
  /** The words after the command's name that aren't flags. */
  words: string[];
  /** The flags given, by name without the dashes. */
  flags: ReadonlySet<string>;
  /** The values of the flags given one (`--as <email>` or `--as=<email>`), by name. */
  values: ReadonlyMap<string, string>;
  /** Every value of each flag given one, in order, for a flag given more than once (`--set`). */
  lists: ReadonlyMap<string, readonly string[]>;
  /** Whether the result is wanted as JSON, for a script. */
  json: boolean;
  env: NodeJS.ProcessEnv;
  terminal: Terminal;
  clock: Clock;
  /** In place of the storage the settings name, for a command working on it directly (tests). */
  storage?: StorageProvider;
  /** In place of the queue keys' own prefix (`paperstack`), for a test api's keys (tests). */
  queuePrefix?: string;
  /** In place of the free room on the backups folder's disk, in bytes (tests). */
  backupsRoom?: number;
}

/** One `paperstack` command, as its help lists it: how it is called (calls.ts), its help and its run. */
export interface Command extends CommandCallShape {
  /** The group the overall help lists it under. */
  group: CommandGroup;
  /** How it is written in the overall help, with its words (`reset-password <email>`). */
  synopsis: string;
  /** Its line in the overall help. */
  summary: string;
  /** Its own `--help`, line by line. */
  help: string[];
  /** Runs it, answering the exit code; a failure it expects is thrown as a `CommandFailure`. */
  run: (call: CommandCall) => Promise<number>;
}

/**
 * A failure a command expects, printed as `detail` (or, under `--json`, as `{ code, detail }`) on
 * standard error, with exit code `exitCode`. `code` is a stable name a script can branch on.
 */
export class CommandFailure extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
    readonly exitCode = 1,
  ) {
    super(detail);
  }

  /** How it prints on standard error. */
  get line(): string {
    return this.detail;
  }

  /** Every line it prints on standard error: its own line, then any hint. */
  get lines(): string[] {
    return [this.line];
  }

  /** What it prints on standard error under `--json`. */
  get json(): unknown {
    return { code: this.code, detail: this.detail };
  }
}

/** A failure printed as one `error:` line on standard error. */
export class ErrorLineFailure extends CommandFailure {
  override get line(): string {
    return `error: ${this.detail}`;
  }
}

/** A failure printed as one `error:` line, then a `hint:` line saying what to do (not under `--json`). */
export class HintedFailure extends ErrorLineFailure {
  constructor(
    code: string,
    detail: string,
    readonly hint: string,
  ) {
    super(code, detail);
  }

  override get lines(): string[] {
    return [this.line, `hint: ${this.hint}`];
  }
}

/** A question answered no, or Ctrl+C pressed at it: nothing was sent, so nothing changed. */
export const cancelled = () => new CommandFailure('cancelled', 'Cancelled. Nothing changed.');

/**
 * `terminal`, its questions cancelled (`cancelled`) on Ctrl+C: nothing has been sent while one is
 * open, so nothing changed.
 */
export function cancelledOnCtrlC(terminal: Terminal): Terminal {
  const { interrupted } = terminal;
  if (interrupted === undefined) return terminal;
  const orCancelled = (asking: Promise<string>) =>
    new Promise<string>((resolve, reject) => {
      const cancel = () => {
        reject(cancelled());
      };
      if (interrupted.aborted) cancel();
      interrupted.addEventListener('abort', cancel, { once: true });
      asking.then(resolve, reject).finally(() => {
        interrupted.removeEventListener('abort', cancel);
      });
    });
  return {
    ...terminal,
    ask: (question) => orCancelled(terminal.ask(question)),
    askHidden: (question) => orCancelled(terminal.askHidden(question)),
  };
}
