import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  postPlugin,
  shortJobTimings,
  startPluginStack,
  type PluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addSettingsCheck, leakSignature, saveSettings } from '../testing/settings-check-plugin.js';
import { everythingInValkey } from '../testing/valkey.js';

// A plugin quoting its own secrets: the settings check plugin, asked to leak, writes them to
// `ctx.log`, stdout and stderr and throws an error quoting them, in a hook, an event handler and a
// job item. Nothing PaperStack writes about those runs holds them, and they never reach Valkey,
// an event or job data.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const apiKey = 'sk-live-acme-5b1e9d7c3a2f4e6d8c0b';
// Characters a regular expression or JSON text treats as special, too.
const webhookToken = 'whk+acme-7d3c9e1b"5f0a$(2d4c)\\6e8b';

/** Each secret's text, and a part of it long enough to tell it by. */
const secretTexts = [apiKey, webhookToken, 'acme-5b1e9d7c', 'acme-7d3c9e1b'];

const expectNoSecret = (text: string) => {
  for (const secret of secretTexts) expect(text).not.toContain(secret);
};

/** The error the plugin throws once its secrets are scrubbed. */
const scrubbedError = 'Refused with [secret] and [secret]';

describe('plugin secrets kept out of everything recorded about a run', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addSettingsCheck(folder, {
      scopes: ['documents:read'],
      events: ['document.created'],
      jobs: [{ key: 'check', label: 'Check' }],
      commands: [{ key: 'check', label: 'Check', description: 'Logs the settings.', job: 'check' }],
    });
    // Two tries, the second only after a wait, so the retry of a failed item waits in Valkey.
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      jobTimings: shortJobTimings({ triesInAll: 2, firstRetryMs: 1_500 }),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  const pluginLines = () => workerLog.from('plugin:settings-check').map(({ message }) => message);

  it('turns on with its secrets saved, then is asked to leak them', async () => {
    expect((await post('settings-check/install')).status).toBe(200);
    expect(
      (await saveSettings(stack.url, stack.cookie, { signature: 'Ann', apiKey, webhookToken }))
        .status,
    ).toBe(200);
    await steps.turnOn('settings-check');
    expect((await saveSettings(stack.url, stack.cookie, { signature: leakSignature })).status).toBe(
      200,
    );
  });

  it('scrubs an event handler’s log lines, printed lines and failed try, message and stack, in the worker log and the stored try', async () => {
    const documentId = await steps.upload('Leaky.txt');

    const [mark] = await waitUntil(async () => {
      const rows = (await stack.sql(
        `select m.tries::text as tries, m.last_error from event_done_marks m
         join events e on e.id = m.event_id
         where m.handler = 'plugin:settings-check' and e.subject_id = $1 and m.last_error is not null`,
        [documentId],
      )) as { tries: string; last_error: string }[];
      expect(rows).toHaveLength(1);
      return rows;
    });
    expect(mark?.last_error).toBe(scrubbedError);
    expect(mark?.tries).toContain(scrubbedError);
    expectNoSecret(mark?.tries ?? '');

    const lines = await waitUntil(() => {
      const found = pluginLines();
      expect(found.some((line) => line.includes('    at '))).toBe(true);
      return found;
    });
    expect(lines).toEqual(
      expect.arrayContaining([
        'Logged apiKey: [secret]',
        'Printed apiKey: [secret]',
        'Wrote apiKey: [secret]',
        'Logged webhookToken: [secret]',
      ]),
    );
    expect(lines.find((line) => line.includes('    at '))).toContain(`Error: ${scrubbedError}`);
    expectNoSecret(workerLog.entries.map(({ message }) => message).join('\n'));
  });

  it('scrubs a job item’s failed tries; its retry waits in Valkey without the secret, as does every key', async () => {
    const started = await post('settings-check/commands/check/run');
    expect(started.status).toBe(200);
    const runId = String(started.body.id);

    // The first try failed: its retry waits as a delayed job.
    await waitUntil(async () => {
      expect(await everythingInValkey()).toContain(runId);
      const items = (await stack.sql(`select state from plugin_job_items where run_id = $1`, [
        runId,
      ])) as { state: string }[];
      expect(items).toEqual([{ state: 'waiting' }]);
    });
    expectNoSecret(await everythingInValkey());

    const items = await waitUntil(async () => {
      const rows = (await stack.sql(`select state, error from plugin_job_items where run_id = $1`, [
        runId,
      ])) as { state: string; error: string | null }[];
      expect(rows[0]?.state).toBe('failed');
      return rows;
    });
    expect(items).toEqual([{ state: 'failed', error: scrubbedError }]);
    expectNoSecret(workerLog.entries.map(({ message }) => message).join('\n'));
  });

  it('scrubs a failing hook’s reason in the api’s answer and the audit entry', async () => {
    const disabled = await post('settings-check/disable');
    expect(disabled.status).toBe(200);
    expect(disabled.body.warning).toBe(
      `Turned off, but the plugin’s clean-up step failed: ${scrubbedError}`,
    );

    const enabled = await post('settings-check/enable', { approvedScopes: ['documents:read'] });
    expect(enabled.status).toBe(422);
    expect(enabled.body.detail).toBe(`Settings check’s turn-on step failed: ${scrubbedError}`);
    expectNoSecret(JSON.stringify(enabled.body));
  });

  it('never holds a secret in Valkey, in an event, in job data or anywhere else in the database but its locked row', async () => {
    expectNoSecret(await everythingInValkey());
    const tables = (await stack.sql(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_type = 'BASE TABLE'`,
    )) as { table_name: string }[];
    expect(tables.map(({ table_name }) => table_name)).toEqual(
      expect.arrayContaining(['events', 'event_done_marks', 'plugin_job_runs', 'audit_entries']),
    );
    for (const { table_name } of tables) {
      const [dump] = (await stack.sql(
        `select coalesce(json_agg(t)::text, '') as rows from "${table_name}" t`,
      )) as { rows: string }[];
      expectNoSecret(dump?.rows ?? '');
    }
    expectNoSecret(workerLog.entries.map(({ message }) => message).join('\n'));
  });
});
