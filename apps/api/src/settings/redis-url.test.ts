import { describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { loadSettings } from './settings.js';

const databaseUrl = 'postgres://localhost/paperstack';

describe('the REDIS_URL setting', () => {
  it('fails at boot and lists a missing REDIS_URL', async () => {
    await expect(startApi(testApiEnv(databaseUrl, { REDIS_URL: undefined }))).rejects.toThrow(
      /^Invalid settings:\n {2}- REDIS_URL: is required$/,
    );
  });

  it.each([
    ['another scheme', 'http://valkey:6379'],
    ['no scheme', 'valkey:6379'],
  ])('fails at boot and lists a REDIS_URL with %s', async (_, value) => {
    await expect(startApi(testApiEnv(databaseUrl, { REDIS_URL: value }))).rejects.toThrow(
      /^Invalid settings:\n {2}- REDIS_URL: must be a redis:\/\/ or rediss:\/\/ connection URL$/,
    );
  });

  it.each([
    'redis://valkey:6379',
    'redis://:s3cret@valkey:6379/0',
    'rediss://default:s3cret@cache.example.com:6380',
  ])('takes %s', (value) => {
    expect(loadSettings(testApiEnv(databaseUrl, { REDIS_URL: value })).REDIS_URL).toBe(value);
  });
});
