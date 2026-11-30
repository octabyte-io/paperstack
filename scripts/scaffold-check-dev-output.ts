// What `npm run dev` printed during `pnpm scaffold-check`'s dev half (scripts/scaffold-check-dev.ts),
// read line by line, and the check that a save restarted only what it should have.

/**
 * What `paperstack dev` prints when it restarts each set of containers. Copied, not imported: the
 * check reads the packed package from outside, as a plugin developer's terminal shows it.
 */
const restartLines = {
  worker: 'Restarting worker…',
  'api-and-worker': 'Restarting api and worker…',
} as const;

export type Restart = keyof typeof restartLines;

/** How many of the last lines a failure shows. */
const shownLines = 30;

/**
 * Everything `npm run dev` printed, line by line (its output and its errors together, as a terminal
 * shows them), and a way to wait for a line.
 */
export class DevOutput {
  readonly lines: string[] = [];
  private partial = '';
  private endedWith: number | null | undefined;
  private readonly listeners = new Set<() => void>();

  /** Takes in a piece of what was printed. */
  add(chunk: string): void {
    const pieces = (this.partial + chunk).split('\n');
    this.partial = pieces.pop() ?? '';
    this.lines.push(...pieces.map((line) => line.replace(/\r$/, '')));
    this.tell();
  }

  /** Marks `npm run dev` as ended with `code`: every wait still open fails. */
  ended(code: number | null): void {
    if (this.partial !== '') this.add('\n');
    this.endedWith = code;
    this.tell();
  }

  /** Where the next line will be, to wait for lines from there on. */
  mark(): number {
    return this.lines.length;
  }

  /**
   * Waits up to `ms` for a line from `from` on matching `pattern` (a whole line for a string) and
   * answers its index; fails naming `what` and the last lines printed.
   */
  waitFor(
    pattern: RegExp | string,
    { what, ms, from = 0 }: { what: string; ms: number; from?: number },
  ): Promise<number> {
    const matches = (line: string) =>
      typeof pattern === 'string' ? line === pattern : pattern.test(line);
    const named = typeof pattern === 'string' ? JSON.stringify(pattern) : String(pattern);
    return new Promise((resolve, reject) => {
      const fail = (why: string) => {
        this.listeners.delete(look);
        clearTimeout(timer);
        reject(new Error(`${what}: ${why}. npm run dev printed last:\n${this.last()}`));
      };
      const look = () => {
        const found = this.lines.findIndex((line, index) => index >= from && matches(line));
        if (found !== -1) {
          this.listeners.delete(look);
          clearTimeout(timer);
          resolve(found);
        } else if (this.endedWith !== undefined) {
          fail(`npm run dev ended with ${String(this.endedWith)} before printing ${named}`);
        }
      };
      const timer = setTimeout(() => {
        fail(`no line ${named} within ${String(ms / 1000)} s`);
      }, ms);
      this.listeners.add(look);
      look();
    });
  }

  private tell(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private last(): string {
    return this.lines.slice(-shownLines).join('\n');
  }
}

/**
 * What is wrong with the restarts `paperstack dev` printed in `lines` (from a save to its
 * "Ready in") when `expected` should have restarted, alone and once; undefined when nothing is.
 */
export function restartProblem(lines: readonly string[], expected: Restart): string | undefined {
  const all: readonly string[] = Object.values(restartLines);
  const printed = lines.filter((line) => all.includes(line));
  if (printed.length === 1 && printed[0] === restartLines[expected]) return undefined;
  const instead =
    printed.length === 0 ? 'no restart' : printed.map((line) => JSON.stringify(line)).join(', ');
  return `expected "${restartLines[expected]}" only, but npm run dev printed ${instead}`;
}
