import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLogger } from '../logging/app-logger.js';
import { addDocuments } from '../testing/documents.js';
import { callApi } from '../testing/folder-access.js';
import { type PluginStack, postPluginCall, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';

// The request id inside plugin work (ADR 0130): a job run started from a request keeps its id, so
// its item's lines, the plugin's own lines and the plugin's api calls back in all show under it; a
// plugin call, and a hook, run under the id of the request that asked for them.

type Line = Record<string, unknown>;

/** Every line the api and the worker write, as JSON, at `debug`. */
const lines: Line[] = [];
const logger = new AppLogger({
  app: 'worker',
  level: 'debug',
  json: true,
  write: (line) => lines.push(JSON.parse(line) as Line),
});

/** A plugin secret Tracer is handed, which must never show in a line. */
const apiKey = 'tracer-secret-5d1e9c';

/**
 * Tracer: its `onEnable`, its plugin call `trace` and each item of its job `trace` log a line with
 * `ctx.log`, print one and quoting its secret, then read the documents through `ctx.api`.
 */
const tracerCode = `const look = async (ctx, what) => {
  ctx.log.info(what + ' with ' + ctx.settings.apiKey);
  console.log(what + ' printed');
  if (ctx.api) await ctx.api.documents.list();
};
export default {
  onEnable: async (ctx) => { await look(ctx, 'Turned on'); },
  calls: { trace: async (facts, ctx) => { await look(ctx, 'Traced call'); return {}; } },
  jobs: {
    trace: {
      items: async () => ['one'],
      run: async (item, input, ctx) => { await look(ctx, 'Traced item'); },
    },
  },
};
`;

const ids = {
  enable: 'e0e0e0e0-1234-4abc-8def-0123456789ab',
  command: 'c0c0c0c0-1234-4abc-8def-0123456789ab',
  call: 'ca11ca11-1234-4abc-8def-0123456789ab',
};

/** The lines matching `fields`, once at least `count` of them are written. */
async function linesWith(fields: Line, count = 1): Promise<Line[]> {
  const matching = () =>
    lines.filter((line) => Object.entries(fields).every(([name, value]) => line[name] === value));
  await vi.waitFor(
    () => {
      expect(matching().length).toBeGreaterThanOrEqual(count);
    },
    { timeout: 20_000, interval: 50 },
  );
  return matching();
}

describe('the request id in plugin work', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  /** The lines written while the plugin was installed and turned on. */
  let turningOn: Line[] = [];

  /** Calls `path` of the api as the Owner, with `requestId` as the request's id. */
  const call = (method: string, path: string, requestId: string, body?: unknown) =>
    callApi(stack.url, stack.cookie, method, path, body, { 'x-request-id': requestId });

  beforeAll(async () => {
    await folder.add('tracer', {
      manifest: testManifest('tracer', {
        scopes: ['documents:read'],
        settings: [{ key: 'apiKey', type: 'secret', label: 'API key' }],
        calls: [{ key: 'trace', label: 'Trace', kind: 'read' }],
        jobs: [{ key: 'trace', label: 'Trace' }],
        commands: [{ key: 'trace-all', label: 'Trace all', description: 'Traces.', job: 'trace' }],
      }),
      code: tracerCode,
    });
    stack = await startPluginStack({ folder, apiLogger: logger, workerLogger: logger });
    const plugin = '/api/v1/plugins/tracer';
    expect((await call('POST', `${plugin}/install`, ids.enable)).status).toBe(200);
    const saved = await call('PATCH', `${plugin}/settings`, ids.enable, { settings: { apiKey } });
    expect(saved.status).toBe(200);
    const enabled = await call('POST', `${plugin}/enable`, ids.enable, {
      approvedScopes: ['documents:read'],
    });
    expect(enabled.status).toBe(200);
    turningOn = [...lines];
  });

  beforeEach(() => {
    lines.length = 0;
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('runs a hook under the id of the request that turned the plugin on', () => {
    expect(turningOn).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          requestId: ids.enable,
          context: 'plugin:tracer',
          plugin: 'tracer',
          message: 'Turned on with [secret]',
        }),
        expect.objectContaining({ requestId: ids.enable, message: 'Turned on printed' }),
      ]),
    );
  });

  it('carries a job run’s id from the request that started it to its item and the plugin’s api calls', async () => {
    const started = await call(
      'POST',
      '/api/v1/plugins/tracer/commands/trace-all/run',
      ids.command,
    );
    expect(started.status).toBe(200);

    const [done] = await linesWith({ requestId: ids.command, message: 'Job item done' });
    expect(done).toMatchObject({
      level: 'info',
      plugin: 'tracer',
      item: 'one',
      attempt: 1,
      durationMs: expect.any(Number) as number,
    });
    const runId = String(done?.runId);
    const [run] = await stack.sql('select request_id from plugin_job_runs where id = $1', [runId]);
    expect(run?.request_id).toBe(ids.command);
    const work = { requestId: ids.command, context: 'plugin:tracer', plugin: 'tracer', runId };
    expect(await linesWith({ ...work, item: 'one', level: 'info' }, 2)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: 'Traced item with [secret]' }),
        expect.objectContaining({ message: 'Traced item printed' }),
      ]),
    );
    await linesWith({ requestId: ids.command, message: 'Job listing done', runId });
    await linesWith({
      requestId: ids.command,
      message: 'Request ended',
      path: '/api/v1/documents',
      plugin: 'tracer',
    });
    expect(JSON.stringify(lines)).not.toContain(apiKey);
  });

  it('runs a plugin call under the caller’s id, its api calls too', async () => {
    const [documentId] = await addDocuments(stack.databaseUrl, stack.owner, 1);

    const answer = await postPluginCall(
      stack.url,
      { cookie: stack.cookie, 'x-request-id': ids.call },
      'tracer',
      'trace',
      { documentId },
    );
    expect(answer.status).toBe(200);

    const work = { requestId: ids.call, context: 'plugin:tracer', plugin: 'tracer' };
    await linesWith({ ...work, message: 'Traced call with [secret]' });
    await linesWith({ ...work, message: 'Traced call printed' });
    await linesWith({
      requestId: ids.call,
      message: 'Request ended',
      path: '/api/v1/documents',
      plugin: 'tracer',
    });
    expect(JSON.stringify(lines)).not.toContain(apiKey);
  });
});
