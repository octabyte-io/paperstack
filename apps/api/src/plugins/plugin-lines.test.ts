import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppLogger } from '../logging/app-logger.js';
import { runInRequestContext } from '../logging/request-context.js';
import { mostPluginLineBytes, PluginLines } from './plugin-lines.js';
import { SecretScrubber } from './secret-scrubber.js';

// A plugin's lines in the worker's log (ADR 0070, ADR 0130): what it logs with `ctx.log` or prints
// shows its secrets as `[secret]`, carries the `plugin` tag and the ids of the work it was written
// in, and is cut at about 8 KB.

type Line = Record<string, unknown>;

const lines: Line[] = [];
Logger.overrideLogger(
  new AppLogger({
    app: 'worker',
    level: 'debug',
    json: true,
    write: (line) => lines.push(JSON.parse(line) as Line),
  }),
);

const apiKey = 'sk-live-4f9a1c2e7b';
const requestId = 'c0ffee00-1234-4abc-8def-0123456789ab';

/** The lines of plugin `ocr`, whose process was handed `apiKey` as a secret setting. */
function ocrLines(): PluginLines {
  const scrubber = new SecretScrubber();
  scrubber.keep({ values: { apiKey, language: 'eng' }, secrets: ['apiKey'] });
  return new PluginLines('ocr', scrubber);
}

beforeEach(() => {
  lines.length = 0;
});

describe('a plugin line', () => {
  it('shows its secrets as [secret], tagged with the plugin and its work’s ids, under its request id', () => {
    ocrLines().write('warn', `Called the service with ${apiKey} (eng)`, {
      requestId,
      runId: 'run-1',
      item: 'doc-7',
    });

    expect(lines).toEqual([
      {
        level: 'warn',
        pid: process.pid,
        timestamp: expect.any(Number) as number,
        message: 'Called the service with [secret] (eng)',
        context: 'plugin:ocr',
        app: 'worker',
        requestId,
        plugin: 'ocr',
        runId: 'run-1',
        item: 'doc-7',
      },
    ]);
  });

  it('carries the event it was handed, at info for ctx.log.info', () => {
    ocrLines().write('info', 'Read the text', { requestId, eventId: 'event-3' });

    expect(lines).toEqual([
      expect.objectContaining({ level: 'info', requestId, plugin: 'ocr', eventId: 'event-3' }),
    ]);
  });

  it('carries no request id when its work has none, even inside another request', () => {
    runInRequestContext({ requestId: 'b7d5e1f0-4c4c-4f43-9a51-1f0f6f1b2c3d' }, () => {
      ocrLines().write('error', 'Printed as it loaded');
    });

    expect(lines).toEqual([
      expect.objectContaining({ level: 'error', plugin: 'ocr', message: 'Printed as it loaded' }),
    ]);
    expect(lines[0]).not.toHaveProperty('requestId');
  });

  it('is cut at about 8 KB, a secret past the cut never showing in part', () => {
    const long = `${'é'.repeat(mostPluginLineBytes)} ${apiKey}`;

    ocrLines().write('info', long, { requestId });

    const message = String(lines[0]?.message);
    expect(Buffer.byteLength(message)).toBeLessThanOrEqual(mostPluginLineBytes);
    expect(Buffer.byteLength(message)).toBeGreaterThan(mostPluginLineBytes - 16);
    expect(message).toMatch(/^é+ \[cut\]$/);
    expect(message).not.toContain('sk-live');
  });

  it('is kept whole at up to 8 KB', () => {
    const whole = 'x'.repeat(mostPluginLineBytes);

    ocrLines().write('info', whole);

    expect(lines[0]?.message).toBe(whole);
  });
});
