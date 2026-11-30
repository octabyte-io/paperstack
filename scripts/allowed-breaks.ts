// The allowed-breaks file at the repo root: one line per change this release makes on purpose to something
// PaperStack promises, read by every compatibility check and copied into the release notes. `#` lines are
// notes. Lines are cleared after the release they were for. Its header explains the line kinds.
//
// Each line says why it is there, which makes it one of three excuses: a real break ("Reason: …"), a false
// alarm ("Not a break, because …") or the security exception ("Security fix: …"). The major-number rule
// (ADR 0148) decides which excuses a check accepts, with no 1.0 switch to remember:
//   A real break is accepted only when this release's major is higher than the compared tag's (2.0.0 after
//   1.x). Within one major, only false alarms and security fixes are; any other line fails. While the
//   compared tag's major is 0, every line is accepted.
import { existsSync, readFileSync } from 'node:fs';

import { type Finding, type Findings, noFindings } from './findings.ts';
import type { Version } from './version.ts';

export const allowedBreaksFile = 'allowed-breaks.txt';

/**
 * The lines of the allowed-breaks file's text the release notes list: the real breaks and security fixes,
 * leaving out false alarms (nothing breaks), notes and blank lines.
 */
export function allowedBreaks(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#') && excuseOf(line) !== 'false alarm');
}

type Excuse = 'real break' | 'false alarm' | 'security fix';

export interface AllowedLine {
  /** The line's number in the file, from 1. */
  readonly number: number;
  readonly text: string;
  readonly excuse: Excuse;
}

/** The release a check compares with (the last `v*` tag) and this release. */
export interface ComparedVersions {
  readonly compared: Version;
  readonly current: Version;
}

export function excuseOf(line: string): Excuse {
  if (/\bSecurity fix:/i.test(line)) return 'security fix';
  if (/\bNot a break, because\b/i.test(line)) return 'false alarm';
  return 'real break';
}

/** What a check compares: the compared release's file and this release's, and the allowed-breaks file's text. */
export interface ComparisonInput {
  readonly released: string;
  readonly current: string;
  readonly allowedBreaks: string;
  readonly versions: ComparedVersions;
}

/**
 * Whether a real break may be excused between these versions: when the major goes up, or while it is 0.
 * Within one major from 1.0 on, nothing that was promised may go.
 */
export function realBreaksExcusable({ compared, current }: ComparedVersions): boolean {
  return compared.major === 0 || current.major > compared.major;
}

/**
 * The lines of the allowed-breaks file's `text` that `owns` picks for the check of `promise`, split by the
 * major-number rule into the ones it accepts and a finding for each it refuses.
 */
export function judgeAllowedBreaks(
  text: string,
  versions: ComparedVersions,
  promise: string,
  owns: (line: string) => boolean,
): { accepted: AllowedLine[]; refused: Finding[] } {
  const lines = text
    .split('\n')
    .map((line, index) => ({ number: index + 1, text: line.trim() }))
    .filter((line) => line.text !== '' && !line.text.startsWith('#') && owns(line.text))
    .map((line) => ({ ...line, excuse: excuseOf(line.text) }));
  if (realBreaksExcusable(versions)) return { accepted: lines, refused: [] };

  const { compared, current } = versions;
  const refused = lines
    .filter((line) => line.excuse === 'real break')
    .map((line) => ({
      promise,
      place: `${allowedBreaksFile} line ${String(line.number)}`,
      change: `"${line.text}" excuses a real break, but this release (${current.text}) keeps the major of v${compared.text}, the release it is compared with`,
      todo: `A real break waits for the next major: undo it and remove its line from ${allowedBreaksFile}. Keep a line only for a false alarm ("… Not a break, because <why>.") or the security exception ("… Security fix: <the hole it closes>.").`,
    }));
  return { accepted: lines.filter((line) => line.excuse !== 'real break'), refused };
}

/** The allowed-breaks file's text, from the folder the script runs in (the repo root); '' when there is none. */
export function readAllowedBreaksFile(): string {
  return existsSync(allowedBreaksFile) ? readFileSync(allowedBreaksFile, 'utf8') : '';
}

/**
 * The `found` breaks of the check of `promise` whose allowed-breaks lines start with the printed break
 * (`<promise>: <place>: <change>`), judged by the major-number rule for `versions`: an accepted line turns its
 * break into a note, and a refused line is a break of its own.
 */
export function excusePrintedBreaks(
  found: readonly Finding[],
  allowedBreaksText: string,
  versions: ComparedVersions,
  promise: string,
): Findings {
  const lines = judgeAllowedBreaks(allowedBreaksText, versions, promise, (line) =>
    line.startsWith(`${promise}: `),
  );
  const findings = noFindings();
  findings.breaks.push(...lines.refused);
  for (const each of found) {
    const printed = `${promise}: ${each.place}: ${each.change}`;
    if (lines.accepted.some(({ text }) => text.startsWith(printed)))
      findings.notes.push(`${each.place}: ${each.change} (allowed by ${allowedBreaksFile}).`);
    else findings.breaks.push(each);
  }
  return findings;
}
