// What every compatibility check (the comparisons `pnpm check` and `pnpm breaking-changes` run) answers, and
// how it is printed: each break reads `<promise>: <exact place>: <what changed>`, then what to do.

/** One break a check found. */
export interface Finding {
  /** The promise it breaks, such as `/api/v1` or `Events`. */
  readonly promise: string;
  /** The exact place, such as `GET /api/v1/documents` or `document.created v1`. */
  readonly place: string;
  readonly change: string;
  /** What to do about it, printed once after the breaks that share it. */
  readonly todo: string;
}

/** What one check found comparing the compared release's file with this release's. */
export interface Findings {
  readonly breaks: Finding[];
  /** Changes worth a look that are not breaks. */
  readonly warnings: string[];
  /** Progress lines, such as a break excused by the allowed-breaks file. */
  readonly notes: string[];
}

export const noFindings = (): Findings => ({ breaks: [], warnings: [], notes: [] });

/** Adds the breaks, warnings and notes of `more` to `into`. */
export function mergeFindings(into: Findings, more: Findings): void {
  into.breaks.push(...more.breaks);
  into.warnings.push(...more.warnings);
  into.notes.push(...more.notes);
}

/** Prints `findings` (notes and warnings to `say`, breaks to `complain`) and answers whether it holds no break. */
export function reportFindings(
  findings: Findings,
  say: (message: string) => void,
  complain: (message: string) => void,
): boolean {
  for (const note of findings.notes) say(note);
  for (const warning of findings.warnings) say(`warning: ${warning}`);
  for (const { promise, place, change } of findings.breaks)
    complain(`${promise}: ${place}: ${change}`);
  for (const todo of new Set(findings.breaks.map((found) => found.todo))) complain(todo);
  return findings.breaks.length === 0;
}
