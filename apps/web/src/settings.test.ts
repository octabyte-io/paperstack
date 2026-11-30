import { describe, expect, it } from 'vitest';
import { bootUntilExit } from './testing/start-web';

/** The message of the one JSON line the refused boot wrote, listing every problem. */
function refusal(stderr: string): string {
  const line = stderr
    .split('\n')
    .filter((each) => each.startsWith('{'))
    .map((each) => JSON.parse(each) as { context?: string; message?: string })
    .find((each) => each.context === 'Settings');
  return line?.message ?? stderr;
}

describe('booting with bad settings', () => {
  it('fails and lists a missing API_INTERNAL_URL', async () => {
    const { exitCode, stderr } = await bootUntilExit({});

    expect(exitCode).toBe(1);
    expect(refusal(stderr)).toMatch(/^Invalid settings: API_INTERNAL_URL: is required/);
  });

  it('fails when API_INTERNAL_URL is not an http(s) URL', async () => {
    const { exitCode, stderr } = await bootUntilExit({ API_INTERNAL_URL: 'ftp://api' });

    expect(exitCode).toBe(1);
    expect(refusal(stderr)).toMatch(/API_INTERNAL_URL: must be an http\(s\) URL/);
  });

  it('fails on a bad TRUSTED_PROXIES entry, naming it', async () => {
    const { exitCode, stderr } = await bootUntilExit({
      API_INTERNAL_URL: 'http://api:3001',
      TRUSTED_PROXIES: '10.0.0.5, proxy.lan',
    });

    expect(exitCode).toBe(1);
    expect(refusal(stderr)).toMatch(/TRUSTED_PROXIES: "proxy.lan" is not an IP address or range/);
  });

  it('fails on a LOG_LEVEL that is not error, warn, info or debug, naming it', async () => {
    const { exitCode, stderr } = await bootUntilExit({
      API_INTERNAL_URL: 'http://api:3001',
      LOG_LEVEL: 'verbose',
    });

    expect(exitCode).toBe(1);
    expect(refusal(stderr)).toMatch(/LOG_LEVEL: must be error, warn, info or debug/);
  });

  it('fails on a SENTRY_DSN that is not a DSN, naming it', async () => {
    const { exitCode, stderr } = await bootUntilExit({
      API_INTERNAL_URL: 'http://api:3001',
      SENTRY_DSN: 'tracker.example/1',
    });

    expect(exitCode).toBe(1);
    expect(refusal(stderr)).toMatch(
      /SENTRY_DSN: must be a DSN such as https:\/\/<key>@<tracker host>\/<project id>/,
    );
  });
});
