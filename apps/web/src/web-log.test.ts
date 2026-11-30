import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { type LogLevelName, webLog } from './web-log';

/** A logger at `level` whose lines the test reads back. */
function captured(level: LogLevelName, json = true) {
  const lines: string[] = [];
  return { log: webLog({ level, json, write: (line) => lines.push(line) }), lines };
}

const fields = {
  requestId: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
  method: 'GET',
  path: '/documents',
  status: 200,
  durationMs: 12,
};

describe("web's log lines", () => {
  it('are one JSON line in the same shape as the api’s, naming web as the app', () => {
    const { log, lines } = captured('info');

    log('info', 'Request', 'Request ended', fields);

    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    expect(line).toEqual({
      level: 'info',
      pid: process.pid,
      timestamp: expect.any(Number) as unknown,
      message: 'Request ended',
      context: 'Request',
      ...fields,
      app: 'web',
    });
  });

  it.each([
    ['error', ['error']],
    ['warn', ['error', 'warn']],
    ['info', ['error', 'warn', 'info']],
    ['debug', ['error', 'warn', 'info', 'debug']],
  ] as const)('at LOG_LEVEL %s keep only %j', (level, kept) => {
    const { log, lines } = captured(level);

    for (const lineLevel of ['error', 'warn', 'info', 'debug'] as const)
      log(lineLevel, 'Request', 'Request ended', fields);

    expect(lines.map((line) => (JSON.parse(line) as { level: string }).level)).toEqual(kept);
  });

  it('are readable coloured text under pnpm dev, with the fields after the message', () => {
    const { log, lines } = captured('info', false);

    log('info', 'Request', 'Request ended', fields);

    const line = lines[0] ?? '';
    expect(line).not.toBe(stripVTControlCharacters(line));
    expect(stripVTControlCharacters(line)).toMatch(
      /^\[web\] \d+ {2}- .+ {5}LOG \[Request\] Request ended \{ requestId: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed', method: 'GET', path: '\/documents', status: 200, durationMs: 12 \}$/,
    );
  });
});
