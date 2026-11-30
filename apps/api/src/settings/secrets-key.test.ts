import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEmptyTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { runCommand } from '../testing/fake-terminal.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv, testSecretsKey } from '../testing/test-api-env.js';
import { startApi } from '../start-api.js';
import { startWorker } from '../start-worker.js';
import { loadSettings, loadWorkerSettings } from './settings.js';

const hint = 'make one with `openssl rand -hex 32`';
const missing = `SECRETS_KEY: is required: ${hint}`;
const malformed = `SECRETS_KEY: must be exactly 64 hex characters: ${hint}`;
const previousMalformed = `SECRETS_PREVIOUS_KEYS: each key must be exactly 64 hex characters, separated by commas: ${hint}`;
const leakedKey = 'not-hex-but-very-secret-0123456789abcdef0123456789abcdef01234567';

/** What a start that should be refused threw. */
const refusal = (started: Promise<unknown>) =>
  started.then(
    () => 'started',
    (error: unknown) => (error as Error).message,
  );

/**
 * Starts the api, the worker or `paperstack` with `env`, answering what it refused with (for
 * the command, its exit code and what it printed as problems).
 */
const starts: Record<string, (env: NodeJS.ProcessEnv) => Promise<string>> = {
  'the api': (env) => refusal(startApi(env)),
  'the worker': (env) => refusal(startWorker(env)),
  paperstack: async (env) => {
    const { code, err } = await runCommand(['reset-password', 'ann@example.com'], env);
    return `${String(code)}\n${err.join('\n')}`;
  },
};

describe.each(Object.keys(starts))("%s won't start without a valid secrets key", (name) => {
  const start = starts[name] as (env: NodeJS.ProcessEnv) => Promise<string>;
  const env = (overrides: NodeJS.ProcessEnv) =>
    testApiEnv('postgres://localhost/paperstack', { PORT: 'not-a-port', ...overrides });

  it.each([
    ['missing', undefined, missing],
    ['empty', '', missing],
    ['too short', 'abc123', malformed],
    ['not hex', leakedKey, malformed],
  ])('refuses a SECRETS_KEY that is %s, with the hint to make one', async (_, value, problem) => {
    const refused = await start(env({ SECRETS_KEY: value }));

    expect(refused).toContain('Invalid settings:');
    expect(refused).toContain(`  - ${problem}`);
    expect(refused).not.toContain(leakedKey);
  });

  it('refuses a malformed entry in SECRETS_PREVIOUS_KEYS the same way', async () => {
    const refused = await start(env({ SECRETS_PREVIOUS_KEYS: `${'ab'.repeat(32)},${leakedKey}` }));

    expect(refused).toContain(`  - ${previousMalformed}`);
    expect(refused).not.toContain(leakedKey);
  });
});

describe('reading the secrets keys', () => {
  const previous = ['ab'.repeat(32), 'CD'.repeat(32)];

  it('reads the current key and the previous ones, for the api and the worker alike', () => {
    for (const load of [loadSettings, loadWorkerSettings]) {
      const { secretsKeys } = load(
        testApiEnv('postgres://localhost/paperstack', {
          SECRETS_PREVIOUS_KEYS: ` ${previous.join(' , ')} `,
        }),
      );

      expect(secretsKeys.previous).toHaveLength(2);
      expect(secretsKeys.current.id).toMatch(/^[0-9a-f]{8}$/);
      expect(secretsKeys.previous.map((key) => key.id)).not.toContain(secretsKeys.current.id);
    }
  });

  it.each([
    ['not set', undefined],
    ['empty', ''],
  ])('has no previous keys when SECRETS_PREVIOUS_KEYS is %s', (_, value) => {
    const { secretsKeys } = loadSettings(
      testApiEnv('postgres://localhost/paperstack', { SECRETS_PREVIOUS_KEYS: value }),
    );

    expect(secretsKeys.previous).toEqual([]);
  });
});

describe('the secrets key in the log', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await database.stop();
  });

  it('is never written while the api starts, runs and stops', async () => {
    const logger = new RecordingLogger();
    const api = await startApi(
      testApiEnv(database.getConnectionUri(), { SECRETS_PREVIOUS_KEYS: 'ab'.repeat(32) }),
      { logger },
    );
    await api.close();

    expect(logger.entries.length).toBeGreaterThan(0);
    const log = JSON.stringify(logger.entries).toLowerCase();
    expect(log).not.toContain(testSecretsKey.toLowerCase());
    expect(log).not.toContain('ab'.repeat(32));
  });
});
