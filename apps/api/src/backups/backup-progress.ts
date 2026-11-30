import type { Terminal } from '../cli/command.js';
import { counted, sizeText } from './backup-words.js';

/** How often a step's live line is shown again at most, in milliseconds. */
const everyMs = 250;

/** One step of a backup under way, counting what it has copied. */
export interface ProgressStep {
  /** Counts `bytes` more copied. */
  add: (bytes: number) => void;
  /** Counts one more file copied. */
  fileDone: () => void;
  /** Ends the step with its done line. */
  done: () => void;
}

/** Where a backup tells how it is going: live per step on a terminal, or nowhere. */
export interface Progress {
  /** Prints `line` once, between steps (the size estimate). */
  note: (line: string) => void;
  /**
   * Starts the step of copying `what`, counting bytes, and files when `files` (how many there are
   * to copy) is given.
   */
  step: (what: string, files?: number) => ProgressStep;
}

const nowhere: Progress = {
  note: () => undefined,
  step: () => ({ add: () => undefined, fileDone: () => undefined, done: () => undefined }),
};

/** `count` files, for a person. */
const filesText = (count: number) => counted(count, 'file');

/**
 * The progress of a backup (ADR 0151) on the error output of `terminal`, or nowhere without one:
 * each step one live line with its bytes and file count (`Copying stored files: 2 of 3 files,
 * 4.0 KB`), shown again at most every quarter second, turning into a done line with its time
 * (`Copied stored files: 3 files, 6.0 KB in 0.2 s`).
 */
export function progressOn(terminal: Terminal | undefined): Progress {
  if (terminal === undefined) return nowhere;
  const live = terminal.status ?? (() => undefined);
  return {
    note: (line) => {
      terminal.err(line);
    },
    step: (what, files) => {
      const startedAt = performance.now();
      let shownAt = startedAt;
      let bytes = 0;
      let copied = 0;
      const soFar = (of: boolean) =>
        files === undefined
          ? sizeText(bytes)
          : `${of ? `${String(copied)} of ${filesText(files)}` : filesText(copied)}, ${sizeText(bytes)}`;
      const show = () => {
        shownAt = performance.now();
        live(`Copying ${what}: ${soFar(true)}`);
      };
      const showNowAndThen = () => {
        if (performance.now() - shownAt >= everyMs) show();
      };
      show();
      return {
        add: (more) => {
          bytes += more;
          showNowAndThen();
        },
        fileDone: () => {
          copied += 1;
          showNowAndThen();
        },
        done: () => {
          const seconds = (performance.now() - startedAt) / 1000;
          terminal.err(`Copied ${what}: ${soFar(false)} in ${seconds.toFixed(1)} s`);
        },
      };
    },
  };
}
