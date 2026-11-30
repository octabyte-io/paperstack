import { describe, expect, it } from 'vitest';
import { startWorker } from '../start-worker.js';
import { testStorageFolder } from '../testing/storage-folders.js';
import { testSecretsKey } from '../testing/test-api-env.js';
import { SecretsKey } from '../secrets/secrets.js';
import { loadWorkerSettings } from './settings.js';

const workerEnv = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  DATABASE_URL: 'postgres://localhost/paperstack',
  STORAGE_LOCAL_PATH: testStorageFolder(),
  REDIS_URL: 'redis://valkey:6379',
  SECRETS_KEY: testSecretsKey,
  PLUGINS_PATH: '/var/lib/paperstack/plugins',
  ...overrides,
});

describe("the worker's settings", () => {
  it('fails at boot and lists a missing DATABASE_URL, PLUGINS_PATH, REDIS_URL, SECRETS_KEY and STORAGE_LOCAL_PATH together', async () => {
    await expect(startWorker({})).rejects.toThrow(
      /^Invalid settings:\n {2}- DATABASE_URL: is required\n {2}- PLUGINS_PATH: is required\n {2}- REDIS_URL: is required\n {2}- SECRETS_KEY: is required: make one with `openssl rand -hex 32`\n {2}- STORAGE_LOCAL_PATH: is required$/,
    );
  });

  it('fails at boot on an empty PLUGINS_PATH', async () => {
    await expect(startWorker(workerEnv({ PLUGINS_PATH: '' }))).rejects.toThrow(
      /^Invalid settings:\n {2}- PLUGINS_PATH: is required$/,
    );
  });

  describe('LOG_LEVEL', () => {
    it('is info unless set, counting empty as not set', () => {
      expect(loadWorkerSettings(workerEnv()).LOG_LEVEL).toBe('info');
      expect(loadWorkerSettings(workerEnv({ LOG_LEVEL: '' })).LOG_LEVEL).toBe('info');
    });

    it.each(['error', 'warn', 'info', 'debug'])('takes %s', (level) => {
      expect(loadWorkerSettings(workerEnv({ LOG_LEVEL: level })).LOG_LEVEL).toBe(level);
    });

    it('stops start-up on any other level, naming it', async () => {
      await expect(startWorker(workerEnv({ LOG_LEVEL: 'INFO' }))).rejects.toThrow(
        /^Invalid settings:\n {2}- LOG_LEVEL: must be error, warn, info or debug$/,
      );
    });
  });

  describe('METRICS_PORT and METRICS_TOKEN', () => {
    it('leaves metrics off unless METRICS_PORT is set, counting empty as not set', () => {
      expect(loadWorkerSettings(workerEnv()).metrics).toBeUndefined();
      expect(
        loadWorkerSettings(workerEnv({ METRICS_PORT: '', METRICS_TOKEN: 'scrape-me' })).metrics,
      ).toBeUndefined();
    });

    it('takes the port, with the token when one is set', () => {
      expect(loadWorkerSettings(workerEnv({ METRICS_PORT: '9464' })).metrics).toEqual({
        port: 9464,
        token: undefined,
      });
      expect(
        loadWorkerSettings(workerEnv({ METRICS_PORT: '9464', METRICS_TOKEN: 'scrape-me' })).metrics,
      ).toEqual({ port: 9464, token: 'scrape-me' });
    });

    it.each(['metrics', '70000', '-1'])('stops start-up on METRICS_PORT %s, naming it', (port) => {
      expect(() => loadWorkerSettings(workerEnv({ METRICS_PORT: port }))).toThrow(
        /^Invalid settings:\n {2}- METRICS_PORT: must be a whole number from 0 to 65535$/,
      );
    });
  });

  describe('SENTRY_DSN', () => {
    it('leaves error reports off when unset or empty', () => {
      expect(loadWorkerSettings(workerEnv()).errorReports).toBeUndefined();
      expect(loadWorkerSettings(workerEnv({ SENTRY_DSN: '' })).errorReports).toBeUndefined();
    });

    it('sends to the DSN’s envelope address, as the api does', () => {
      expect(
        loadWorkerSettings(
          workerEnv({
            SENTRY_DSN: 'https://4f1e2d@o12.ingest.sentry.io/4507',
            NODE_ENV: 'staging',
          }),
        ).errorReports,
      ).toEqual({
        host: 'o12.ingest.sentry.io',
        url: 'https://o12.ingest.sentry.io/api/4507/envelope/',
        publicKey: '4f1e2d',
        environment: 'staging',
      });
    });

    it('stops start-up on a SENTRY_DSN that is not a DSN, naming it', () => {
      expect(() => loadWorkerSettings(workerEnv({ SENTRY_DSN: 'tracker.example/1' }))).toThrow(
        /- SENTRY_DSN: must be a DSN such as/,
      );
    });
  });

  describe.each(['THUMBNAIL_CONCURRENCY', 'TEXT_CONCURRENCY', 'PLUGIN_JOB_CONCURRENCY'] as const)(
    '%s',
    (name) => {
      it.each([
        ['zero', '0'],
        ['negative', '-1'],
        ['a decimal', '1.5'],
        ['text', 'lots'],
      ])('fails at boot and is listed when it is %s', async (_, value) => {
        await expect(startWorker(workerEnv({ [name]: value }))).rejects.toThrow(
          new RegExp(`^Invalid settings:\\n {2}- ${name}: must be a whole number, 1 or more$`),
        );
      });

      it.each([
        ['not set', undefined],
        ['empty', ''],
      ])('runs 2 jobs at once when it is %s', (_, value) => {
        expect(loadWorkerSettings(workerEnv({ [name]: value }))[name]).toBe(2);
      });

      it('takes 4', () => {
        expect(loadWorkerSettings(workerEnv({ [name]: '4' }))[name]).toBe(4);
      });
    },
  );

  describe('PLUGIN_MEMORY_MB', () => {
    it.each([
      ['below 64', '63'],
      ['zero', '0'],
      ['a decimal', '128.5'],
      ['text', 'lots'],
    ])('fails at boot and is listed when it is %s', async (_, value) => {
      await expect(startWorker(workerEnv({ PLUGIN_MEMORY_MB: value }))).rejects.toThrow(
        /^Invalid settings:\n {2}- PLUGIN_MEMORY_MB: must be a whole number of megabytes, 64 or more$/,
      );
    });

    it.each([
      ['not set', undefined],
      ['empty', ''],
    ])('caps each plugin’s process at 256 MB when it is %s', (_, value) => {
      expect(loadWorkerSettings(workerEnv({ PLUGIN_MEMORY_MB: value })).PLUGIN_MEMORY_MB).toBe(256);
    });

    it('takes 1024', () => {
      expect(loadWorkerSettings(workerEnv({ PLUGIN_MEMORY_MB: '1024' })).PLUGIN_MEMORY_MB).toBe(
        1024,
      );
    });
  });

  describe('API_INTERNAL_URL', () => {
    it.each([
      ['not a URL', 'api:3001'],
      ['not http', 'ftp://api:3001'],
    ])('fails at boot and is listed when it is %s', async (_, value) => {
      await expect(startWorker(workerEnv({ API_INTERNAL_URL: value }))).rejects.toThrow(
        /^Invalid settings:\n {2}- API_INTERNAL_URL: must be an http:\/\/ or https:\/\/ address, such as http:\/\/api:3001$/,
      );
    });

    it.each([
      ['not set', undefined],
      ['empty', ''],
    ])('calls the api on this machine’s port 3001 when it is %s', (_, value) => {
      expect(loadWorkerSettings(workerEnv({ API_INTERNAL_URL: value })).API_INTERNAL_URL).toBe(
        'http://127.0.0.1:3001',
      );
    });

    it('takes the api’s private address', () => {
      expect(
        loadWorkerSettings(workerEnv({ API_INTERNAL_URL: 'http://api:3001' })).API_INTERNAL_URL,
      ).toBe('http://api:3001');
    });
  });

  it('needs no email or public-address settings, and ignores the api-only ones', () => {
    const settings = loadWorkerSettings(
      workerEnv({ SMTP_HOST: 'mail.example.com', PORT: 'not-a-port', PUBLIC_URL: 'nope' }),
    );

    expect(settings).toEqual({
      DATABASE_URL: 'postgres://localhost/paperstack',
      REDIS_URL: 'redis://valkey:6379',
      PLUGINS_PATH: '/var/lib/paperstack/plugins',
      THUMBNAIL_CONCURRENCY: 2,
      TEXT_CONCURRENCY: 2,
      PLUGIN_MEMORY_MB: 256,
      PLUGIN_JOB_CONCURRENCY: 2,
      API_INTERNAL_URL: 'http://127.0.0.1:3001',
      LOG_LEVEL: 'info',
      storage: { provider: 'local', localPath: expect.any(String) as string },
      secretsKeys: { current: expect.any(SecretsKey) as SecretsKey, previous: [] },
    });
  });
});
