import { describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { loadSettings } from './settings.js';

const databaseUrl = 'postgres://localhost/paperstack';

const errorReportsWith = (value: string | undefined, env: NodeJS.ProcessEnv = {}) =>
  loadSettings(testApiEnv(databaseUrl, { SENTRY_DSN: value, ...env })).errorReports;

describe('the SENTRY_DSN setting', () => {
  it.each([
    ['not set', undefined],
    ['empty', ''],
  ])('leaves error reports off when %s', (_, value) => {
    expect(errorReportsWith(value)).toBeUndefined();
  });

  it.each([
    [
      'https://4f1e2d@o12.ingest.sentry.io/4507',
      { host: 'o12.ingest.sentry.io', url: 'https://o12.ingest.sentry.io/api/4507/envelope/' },
    ],
    [
      'http://4f1e2d@glitchtip.local:8000/3',
      { host: 'glitchtip.local:8000', url: 'http://glitchtip.local:8000/api/3/envelope/' },
    ],
    [
      'https://4f1e2d:old-secret@bugs.example.com/tracker/12',
      { host: 'bugs.example.com', url: 'https://bugs.example.com/tracker/api/12/envelope/' },
    ],
  ])('sends to the envelope address of %s, with its public key', (dsn, expected) => {
    expect(errorReportsWith(dsn, { NODE_ENV: 'production' })).toEqual({
      ...expected,
      publicKey: '4f1e2d',
      environment: 'production',
    });
  });

  it('names the environment from NODE_ENV, production when unset', () => {
    const dsn = 'https://4f1e2d@bugs.example.com/1';
    expect(errorReportsWith(dsn, { NODE_ENV: 'development' })?.environment).toBe('development');
    expect(errorReportsWith(dsn, { NODE_ENV: undefined })?.environment).toBe('production');
  });

  it.each([
    ['no key', 'https://bugs.example.com/1'],
    ['no project', 'https://4f1e2d@bugs.example.com/'],
    ['another scheme', 'ftp://4f1e2d@bugs.example.com/1'],
    ['a query', 'https://4f1e2d@bugs.example.com/1?debug=1'],
    ['no address at all', 'sentry'],
  ])('stops start-up on a DSN with %s, naming it', async (_, value) => {
    await expect(startApi(testApiEnv(databaseUrl, { SENTRY_DSN: value }))).rejects.toThrow(
      /^Invalid settings:\n {2}- SENTRY_DSN: must be a DSN such as https:\/\/<key>@<tracker host>\/<project id>$/,
    );
  });
});
