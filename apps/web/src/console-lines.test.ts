import { describe, expect, it } from 'vitest';
import { checkSettingsAtBoot } from './check-settings-at-boot';
import { consoleAsLines } from './console-lines';
import { webLog } from './web-log';

// In the built image every line web prints is JSON (ADR 0130): what Next.js and our own code print
// with `console` becomes a web line, an error in it cleaned; a boot refusal is a line too.

/** A JSON web log at `info` whose lines the test reads back. */
function captured() {
  const lines: Record<string, unknown>[] = [];
  const log = webLog({
    level: 'info',
    json: true,
    write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
  });
  return { log, lines };
}

/** Prints nothing. */
const quiet: (...values: unknown[]) => void = () => undefined;

/** A console of its own, so the test's own output is left alone. */
const aConsole = () => ({ error: quiet, warn: quiet, log: quiet, info: quiet, debug: quiet });

describe('console output in the built image', () => {
  it('is one JSON web line per call, at the call’s level', () => {
    const { log, lines } = captured();
    const printed = aConsole();
    consoleAsLines(log, printed);

    printed.log('\u001b[32m✓\u001b[39m Ready in %dms', 120);
    printed.warn('A warning');
    printed.debug('Below the level');

    expect(lines).toEqual([
      expect.objectContaining({ level: 'info', context: 'Console', message: '✓ Ready in 120ms' }),
      expect.objectContaining({ level: 'warn', context: 'Console', message: 'A warning' }),
    ]);
    expect(lines[0]).toMatchObject({ app: 'web' });
  });

  it('shows an error by its type and cleaned message only, one line', () => {
    const { log, lines } = captured();
    const printed = aConsole();
    consoleAsLines(log, printed);

    printed.error(' ⨯', new TypeError('No title for ann@example.com in /srv/files/Lease.pdf'));
    printed.error('Failed for ann@example.com\n    at secret (file.js:1:1)');

    expect(lines.map((line) => [line.level, line.message])).toEqual([
      ['error', '⨯ TypeError: No title for [removed] in [removed]'],
      ['error', 'Failed for [removed]'],
    ]);
  });
});

describe('a boot with invalid settings', () => {
  it('writes one JSON error line listing every problem, then exits 1', () => {
    const { log, lines } = captured();
    const exits: number[] = [];

    checkSettingsAtBoot(
      { NODE_ENV: 'test', API_URL: 'not a url', LOG_LEVEL: 'loud' },
      log,
      (code) => {
        exits.push(code);
      },
    );

    expect(exits).toEqual([1]);
    expect(lines).toEqual([
      expect.objectContaining({ level: 'error', context: 'Settings', app: 'web' }),
    ]);
    expect(lines[0]?.message).toMatch(
      /^Invalid settings: .*LOG_LEVEL: must be error, warn, info or debug/,
    );
  });
});
