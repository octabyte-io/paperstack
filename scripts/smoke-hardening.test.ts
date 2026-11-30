import { describe, expect, it } from 'vitest';

import { documentedDefault, sessionCookie } from './smoke-hardening.ts';

describe('sessionCookie', () => {
  it('reads the plain cookie sent over http: its name and flags, without Secure', () => {
    expect(
      sessionCookie([
        'paperstack_session=abc123; Max-Age=2592000; Path=/; Expires=Tue, 17 Nov 2026 10:00:00 GMT; HttpOnly; SameSite=Lax',
      ]),
    ).toEqual({
      name: 'paperstack_session',
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
    });
  });

  it('reads the __Host- cookie sent over https with Secure, whatever case the flags are in', () => {
    expect(
      sessionCookie(['__Host-paperstack_session=abc123; path=/; httponly; secure; samesite=lax']),
    ).toEqual({
      name: '__Host-paperstack_session',
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
    });
  });

  it('picks the session cookie out of other cookies', () => {
    expect(
      sessionCookie(['theme=dark; Path=/', 'paperstack_session=abc; Path=/; HttpOnly'])?.name,
    ).toBe('paperstack_session');
  });

  it('answers undefined when no session cookie was set', () => {
    expect(sessionCookie(['theme=dark; Path=/'])).toBeUndefined();
    expect(sessionCookie([])).toBeUndefined();
  });
});

describe('documentedDefault', () => {
  const envExample = [
    '# Searches per signed-in user.',
    '# RATE_LIMIT_SEARCH_PER_MINUTE=120',
    '# RATE_LIMIT_SIGNED_OUT_PER_MINUTE=300',
    'API_PORT=3001',
  ].join('\n');

  it('reads the default a commented-out setting line documents', () => {
    expect(documentedDefault(envExample, 'RATE_LIMIT_SIGNED_OUT_PER_MINUTE')).toBe(300);
    expect(documentedDefault(envExample, 'RATE_LIMIT_SEARCH_PER_MINUTE')).toBe(120);
  });

  it('fails when the setting has no documented default', () => {
    expect(() => documentedDefault(envExample, 'RATE_LIMIT_PER_MINUTE')).toThrow(
      '.env.example documents no default for RATE_LIMIT_PER_MINUTE',
    );
  });
});
