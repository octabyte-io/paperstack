import { expect, vi } from 'vitest';
import { AppLogger } from '../logging/app-logger.js';

/** One captured log line, as its JSON reads. */
export type Line = Record<string, unknown>;

/**
 * A JSON logger at `debug` for a test's api and worker (and the lines it captured, oldest first):
 * pass `logger` as both their loggers, and wait for lines with `linesWith`.
 */
export function capturedLines() {
  const lines: Line[] = [];
  const logger = new AppLogger({
    app: 'worker',
    level: 'debug',
    json: true,
    write: (line) => lines.push(JSON.parse(line) as Line),
  });

  /** The lines matching `fields`, once at least `count` of them are written (up to 30 s). */
  async function linesWith(fields: Line, count = 1): Promise<Line[]> {
    const matching = () =>
      lines.filter((line) => Object.entries(fields).every(([name, value]) => line[name] === value));
    await vi.waitFor(
      () => {
        expect(matching().length).toBeGreaterThanOrEqual(count);
      },
      { timeout: 30_000, interval: 50 },
    );
    return matching();
  }

  return { lines, logger, linesWith };
}
