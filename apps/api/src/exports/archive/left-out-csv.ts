import type { LeftOutReason } from '../export-picture.js';
import { csvFile } from './archive-names.js';

// `left out.csv` (ADR 0131): one row per document the person sees but which is not in `files/`, and
// per version whose file vanished or was damaged while the ZIP was written, written by the CSV cell
// rule (archive-names.ts) so Excel opens it with accents right and never runs a cell as a formula.

/** One left-out document: its title, the folder it sits in (its path inside `files/`) and why. */
export interface LeftOutRow {
  title: string;
  folder: string;
  reason: LeftOutReason;
}

/** Each reason as the file says it. */
const reasonWords: Record<LeftOutReason, string> = {
  view_only: 'You may only view it',
  deleted_while_running: 'Deleted while the export ran',
  missing_or_damaged: 'File missing or damaged',
};

/** The whole of `left out.csv`, its header first. */
export function leftOutCsv(rows: readonly LeftOutRow[]): string {
  return csvFile([
    ['Title', 'Folder', 'Reason'],
    ...rows.map((row) => [row.title, row.folder, reasonWords[row.reason]]),
  ]);
}

/** A cell the cell rule guarded with `'` (see `csvCell`), the `'` to take off when reading it back. */
const guardedFormula = /^'[=+\-@\t\r]/u;

/** The cells of each line of a CSV file `text` the cell rule wrote (every cell quoted). */
function csvLines(text: string): string[][] {
  const lines: string[][] = [];
  let line: string[] = [];
  let at = text.startsWith('﻿') ? 1 : 0;
  while (at < text.length) {
    const char = text[at];
    if (char === '\r' || char === '\n') {
      if (line.length > 0) lines.push(line);
      line = [];
      at += 1;
    } else if (char === ',') {
      at += 1;
    } else {
      // A quoted cell, its quotes doubled.
      let cell = '';
      at += 1;
      for (;;) {
        const next = text.indexOf('"', at);
        if (next === -1) throw new Error('left out.csv has a cell with no closing quote.');
        cell += text.slice(at, next);
        at = next + 1;
        if (text[at] !== '"') break;
        cell += '"';
        at += 1;
      }
      line.push(guardedFormula.test(cell) ? cell.slice(1) : cell);
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

/** Each reason by the words the file says it in. */
const reasonsByWords = new Map(
  Object.entries(reasonWords).map(([reason, words]) => [words, reason as LeftOutReason]),
);

/**
 * The rows of `left out.csv` read back from its `text`, as {@link leftOutCsv} wrote them: what
 * `paperstack export` reads to name the files that vanished while the ZIP was written.
 */
export function readLeftOutCsv(text: string): LeftOutRow[] {
  return csvLines(text)
    .slice(1)
    .flatMap(([title = '', folder = '', words = '']) => {
      const reason = reasonsByWords.get(words);
      return reason === undefined ? [] : [{ title, folder, reason }];
    });
}
