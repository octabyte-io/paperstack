import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Secrets, SecretsKey } from '../secrets/secrets.js';
import { postPlugin, startPluginStack, type PluginStack } from '../testing/plugin-stack.js';
import { runCommand } from '../testing/fake-terminal.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import {
  addSettingsCheck,
  saveSettings,
  secretsOf,
  settingsOf,
} from '../testing/settings-check-plugin.js';
import { testApiEnv, testSecretsKey } from '../testing/test-api-env.js';

// Rotating the secrets key (ADR 0060): a key that doesn't fit the stored secrets is told at once,
// an old key in `SECRETS_PREVIOUS_KEYS` still opens them, and `paperstack reencrypt-secrets`
// re-encrypts them under the new key so the old one can go.

/** Secrets that show up wherever any part of them is written down. */
const apiKey = 'sk-live-3a9e1c7b5d2f4a6c8e0b1d3f5a7c9e2b';
const webhookToken = 'whk-8f2d4b6a0c1e3f5a7b9d';

const otherKey = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const newKey = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0';

const waitUntil = (check: () => unknown) => vi.waitFor(check, { timeout: 10_000, interval: 20 });

describe('rotating the secrets key', () => {
  const folder = TestPluginsFolder.make();
  const logger = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    await addSettingsCheck(folder);
    stack = await startPluginStack({ folder, apiLogger: logger });
    expect((await postPlugin(stack.url, stack.cookie, 'settings-check/install')).status).toBe(200);
    const saved = await saveSettings(stack.url, stack.cookie, { apiKey, webhookToken });
    expect(saved.status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const read = async () => secretsOf((await settingsOf(stack.url, stack.cookie)).body);
  const keyIdsOfRows = async () =>
    ((await stack.sql(`select value from plugin_secrets order by key`)) as { value: string }[]).map(
      ({ value }) => value.split('.')[1],
    );
  /** Restarts PaperStack with `env` as its keys, keeping only what the api logs from now on. */
  const restartWith = async (env: NodeJS.ProcessEnv) => {
    logger.entries.length = 0;
    stack = await stack.restart({ env });
  };
  const secretsWarnings = () =>
    logger
      .from('Secrets')
      .filter(({ level }) => level === 'warn')
      .map(({ message }) => message);

  it('with a key that fits none of them, warns once with the count and reads them as unreadable', async () => {
    await restartWith({ SECRETS_KEY: otherKey });

    expect(secretsWarnings()).toEqual([
      '2 plugin secrets are locked with a secrets key this PaperStack doesn’t have (neither SECRETS_KEY nor one of SECRETS_PREVIOUS_KEYS), so they can’t be read. Start PaperStack with the key they were locked with, or have an Owner or Admin enter them again.',
    ]);
    const logged = JSON.stringify(logger.entries);
    for (const hidden of [apiKey, webhookToken, testSecretsKey, otherKey]) {
      expect(logged).not.toContain(hidden);
    }
    expect(await read()).toMatchObject({
      apiKey: { state: 'unreadable' },
      webhookToken: { state: 'unreadable' },
    });
  });

  it('with the old key in SECRETS_PREVIOUS_KEYS, still reads them and locks new saves with the new key', async () => {
    await restartWith({ SECRETS_KEY: newKey, SECRETS_PREVIOUS_KEYS: testSecretsKey });

    expect(secretsWarnings()).toEqual([]);
    expect(await read()).toMatchObject({
      apiKey: { state: 'set' },
      webhookToken: { state: 'set' },
    });
    const old = new SecretsKey(testSecretsKey).id;
    expect(await keyIdsOfRows()).toEqual([old, old]);

    await saveSettings(stack.url, stack.cookie, { webhookToken: 'whk-second' });

    expect(await keyIdsOfRows()).toEqual([old, new SecretsKey(newKey).id]);
  });

  describe('paperstack reencrypt-secrets', () => {
    const rotatedEnv = () =>
      testApiEnv(stack.databaseUrl, { SECRETS_KEY: newKey, SECRETS_PREVIOUS_KEYS: testSecretsKey });
    const reencrypt = (env: NodeJS.ProcessEnv = rotatedEnv(), json = false) =>
      runCommand(['reencrypt-secrets', ...(json ? ['--json'] : [])], env);
    const placeOf = (key: string) => ({
      organizationId: stack.owner.organizationId,
      plugin: 'settings-check',
      key,
    });
    const lockedWith = (hex: string, value: string, key: string) =>
      new Secrets({ current: new SecretsKey(hex), previous: [] }).lock(value, placeOf(key));
    const rows = async () =>
      (await stack.sql(`select key, value from plugin_secrets order by key`)) as {
        key: string;
        value: string;
      }[];
    const auditEntries = async () =>
      (
        (await stack.sql('select count(*)::int as count from audit_entries')) as [{ count: number }]
      )[0].count;

    it('re-encrypts every secret it can read under the new key, with counts, and writes no audit entry', async () => {
      // A secret of a setting since dropped, locked under a key this install never had.
      await stack.sql(
        `insert into plugin_secrets (installed_plugin_id, key, value, set_by, set_at)
         select id, 'retiredToken', $1, installed_by, now() from installed_plugins where name = 'settings-check'`,
        [lockedWith(otherKey, 'whk-retired', 'retiredToken')],
      );
      const entries = await auditEntries();

      expect(await reencrypt()).toEqual({
        code: 0,
        out: ['re-encrypted 1, already current 1, can’t be read 1'],
        err: [],
      });
      const current = new SecretsKey(newKey).id;
      expect((await rows()).map(({ value }) => value.split('.')[1])).toEqual([
        current,
        new SecretsKey(otherKey).id,
        current,
      ]);
      expect(await auditEntries()).toBe(entries);
    });

    it('changes nothing when run again', async () => {
      const before = await rows();

      expect((await reencrypt()).out).toEqual([
        're-encrypted 0, already current 2, can’t be read 1',
      ]);
      expect(await rows()).toEqual(before);
    });

    it('skips a value changed while it runs, and re-encrypts it when run again', async () => {
      const oldLocked = (value: string) => lockedWith(testSecretsKey, value, 'apiKey');
      await stack.sql(`update plugin_secrets set value = $1 where key = 'apiKey'`, [
        oldLocked(apiKey),
      ]);
      const saving = new pg.Client({ connectionString: stack.databaseUrl });
      await saving.connect();
      const changed = oldLocked('sk-live-changed-meanwhile');
      try {
        await saving.query('begin');
        await saving.query(`update plugin_secrets set value = $1 where key = 'apiKey'`, [changed]);
        const running = reencrypt();
        // The command has read the old value and now waits for the save to finish.
        await waitUntil(async () => {
          const waiting = await stack.sql(
            `select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like 'update "plugin_secrets"%'`,
          );
          expect(waiting).toHaveLength(1);
        });
        await saving.query('commit');

        expect((await running).out).toEqual([
          're-encrypted 0, already current 1, can’t be read 1, changed meanwhile 1 (run it again to re-encrypt those)',
        ]);
      } finally {
        await saving.end();
      }
      expect((await rows())[0]).toEqual({ key: 'apiKey', value: changed });

      expect((await reencrypt()).out).toEqual([
        're-encrypted 1, already current 1, can’t be read 1',
      ]);
    });

    it('under --json, prints the counts as { reencrypted, alreadyCurrent, unreadable, changedMeanwhile }', async () => {
      expect(await reencrypt(rotatedEnv(), true)).toEqual({
        code: 0,
        out: ['{"reencrypted":0,"alreadyCurrent":2,"unreadable":1,"changedMeanwhile":0}'],
        err: [],
      });
    });

    it('lets the old key go: the secrets still read, under the new key alone', async () => {
      await restartWith({ SECRETS_KEY: newKey, SECRETS_PREVIOUS_KEYS: '' });

      expect(await read()).toMatchObject({
        apiKey: { state: 'set' },
        webhookToken: { state: 'set' },
      });
      // Only the secret no key here ever opened is still told of.
      expect(secretsWarnings()).toEqual([
        '1 plugin secret is locked with a secrets key this PaperStack doesn’t have (neither SECRETS_KEY nor one of SECRETS_PREVIOUS_KEYS), so it can’t be read. Start PaperStack with the key it was locked with, or have an Owner or Admin enter it again.',
      ]);
      const newOnly = new Secrets({ current: new SecretsKey(newKey), previous: [] });
      const [apiKeyRow, , webhookRow] = await rows();
      expect(newOnly.unlock(apiKeyRow?.value ?? '', placeOf('apiKey'))).toBe(
        'sk-live-changed-meanwhile',
      );
      expect(newOnly.unlock(webhookRow?.value ?? '', placeOf('webhookToken'))).toBe('whk-second');
    });
  });
});
