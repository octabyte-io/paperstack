import { describe, expect, it } from 'vitest';
import { shownLogLine } from './log-filter.js';

/** A line as `docker compose logs --no-color` gives it: the container's name, then the api's own line. */
const fromWorker = (line: string) => `worker-1  | ${line}`;
const fromApi = (line: string) => `api-1     | ${line}`;

/** A line as PaperStack's logger writes it inside the container, with its colours. */
const nest = (level: string, context: string, message: string) =>
  `\u001b[32m[Nest] 1  - \u001b[39m10/26/2026, 9:21:33 AM \u001b[32m${level.padStart(7)}\u001b[39m ` +
  `\u001b[33m[${context}]\u001b[39m \u001b[32m${message}\u001b[39m\u001b[38;5;3m +3ms\u001b[39m`;

const quiet = { pluginName: 'my-plugin', verbose: false };
const verbose = { pluginName: 'my-plugin', verbose: true };

describe('the log filter', () => {
  it("shows the plugin's own lines marked with its name", () => {
    expect(
      shownLogLine(fromWorker(nest('LOG', 'plugin:my-plugin', 'New document: Invoice')), quiet),
    ).toBe('[my-plugin] New document: Invoice');
  });

  it("marks the plugin's own warnings and errors as such", () => {
    expect(shownLogLine(fromWorker(nest('WARN', 'plugin:my-plugin', 'Slow answer')), quiet)).toBe(
      '[my-plugin] warning: Slow answer',
    );
    expect(shownLogLine(fromWorker(nest('ERROR', 'plugin:my-plugin', 'Boom')), quiet)).toBe(
      '[my-plugin] error: Boom',
    );
  });

  it('shows every warning and error from the api and the worker, saying where it came from', () => {
    expect(shownLogLine(fromApi(nest('WARN', 'PluginCatalogue', 'Folder unreadable')), quiet)).toBe(
      'api warning: [PluginCatalogue] Folder unreadable',
    );
    expect(shownLogLine(fromWorker(nest('ERROR', 'Queue', 'Lost Valkey')), quiet)).toBe(
      'worker error: [Queue] Lost Valkey',
    );
    expect(shownLogLine(fromWorker(nest('FATAL', 'Queue', 'Gave up')), quiet)).toBe(
      'worker error: [Queue] Gave up',
    );
  });

  it("hides PaperStack's routine info lines", () => {
    for (const line of [
      fromApi(nest('LOG', 'RoutesResolver', 'DocumentsController {/api/v1/documents}')),
      fromApi(nest('LOG', 'NestApplication', 'Nest application successfully started')),
      fromWorker(nest('DEBUG', 'PluginHost', 'Started my-plugin')),
      fromWorker(nest('VERBOSE', 'PluginHost', 'Heard from my-plugin')),
    ]) {
      expect(shownLogLine(line, quiet)).toBeUndefined();
    }
  });

  it("hides another plugin's info lines like PaperStack's, but not its warnings", () => {
    expect(
      shownLogLine(fromWorker(nest('LOG', 'plugin:auto-tag', 'Tagged Invoice')), quiet),
    ).toBeUndefined();
    expect(shownLogLine(fromWorker(nest('WARN', 'plugin:auto-tag', 'No tags')), quiet)).toBe(
      'worker warning: [plugin:auto-tag] No tags',
    );
  });

  it("shows lines that aren't the logger's, such as a stack trace, and drops empty ones", () => {
    expect(
      shownLogLine(fromWorker('    at handle (file:///plugin/dist/index.js:3:9)'), quiet),
    ).toBe('worker:     at handle (file:///plugin/dist/index.js:3:9)');
    expect(shownLogLine(fromApi(''), quiet)).toBeUndefined();
    expect(shownLogLine('', quiet)).toBeUndefined();
  });

  it('reads lines without a container name too', () => {
    expect(shownLogLine(nest('LOG', 'plugin:my-plugin', 'Hello'), quiet)).toBe('[my-plugin] Hello');
    expect(shownLogLine(nest('WARN', 'Queue', 'Slow'), quiet)).toBe('warning: [Queue] Slow');
  });

  describe('in the built images, which log one JSON line per entry', () => {
    /** A line as the built images' logger writes it: one JSON object, with the app and request fields. */
    const json = (level: string, context: string, message: string, extra = {}) =>
      JSON.stringify({
        level,
        pid: 1,
        timestamp: 1794502699680,
        message,
        context,
        app: 'worker',
        ...extra,
      });

    it("shows the plugin's own lines marked with its name, and its warnings and errors as such", () => {
      expect(
        shownLogLine(fromWorker(json('info', 'plugin:my-plugin', 'New document: Invoice')), quiet),
      ).toBe('[my-plugin] New document: Invoice');
      expect(shownLogLine(fromWorker(json('warn', 'plugin:my-plugin', 'Slow answer')), quiet)).toBe(
        '[my-plugin] warning: Slow answer',
      );
      expect(shownLogLine(fromWorker(json('error', 'plugin:my-plugin', 'Boom')), quiet)).toBe(
        '[my-plugin] error: Boom',
      );
    });

    it('shows every warning and error from the api and the worker, with its stack', () => {
      expect(
        shownLogLine(fromApi(json('warn', 'PluginCatalogue', 'Folder unreadable')), quiet),
      ).toBe('api warning: [PluginCatalogue] Folder unreadable');
      expect(
        shownLogLine(
          fromWorker(
            json('fatal', 'Queue', 'Gave up', { stack: ['Error: Gave up\n    at run (q.js:1:1)'] }),
          ),
          quiet,
        ),
      ).toBe('worker error: [Queue] Gave up\nError: Gave up\n    at run (q.js:1:1)');
    });

    it("hides PaperStack's routine lines and another plugin's info lines", () => {
      for (const line of [
        fromApi(
          json('info', 'Request', 'Request ended', {
            method: 'GET',
            path: '/api/v1/me',
            status: 401,
          }),
        ),
        fromWorker(json('debug', 'PluginHost', 'Started my-plugin')),
        fromWorker(json('verbose', 'PluginHost', 'Heard from my-plugin')),
        fromWorker(json('info', 'plugin:auto-tag', 'Tagged Invoice')),
      ]) {
        expect(shownLogLine(line, quiet)).toBeUndefined();
      }
    });

    it("shows JSON that isn't the logger's as it came", () => {
      expect(shownLogLine(fromWorker('{"hello":"there"}'), quiet)).toBe(
        'worker: {"hello":"there"}',
      );
    });
  });

  it('with --verbose shows every line as it came', () => {
    for (const line of [
      fromApi(nest('LOG', 'RoutesResolver', 'DocumentsController {/api/v1/documents}')),
      fromWorker(nest('LOG', 'plugin:auto-tag', 'Tagged Invoice')),
      fromWorker(nest('DEBUG', 'PluginHost', 'Started my-plugin')),
      fromWorker(nest('LOG', 'plugin:my-plugin', 'New document: Invoice')),
    ]) {
      expect(shownLogLine(line, verbose)).toBe(line);
    }
  });
});
