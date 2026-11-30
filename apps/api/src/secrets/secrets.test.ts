import { describe, expect, it } from 'vitest';
import { inspect } from 'node:util';
import { pluginLoginPassword, Secrets, SecretsKey, unreadable } from './secrets.js';

const currentHex = '0f1e2d3c4b5a69788796a5b4c3d2e1f000112233445566778899aabbccddeeff';
const previousHex = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const otherHex = 'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100';

const place = {
  organizationId: '0b6c1e2a-4f0d-4b8e-9c55-1f2a3b4c5d6e',
  plugin: 'ocr',
  key: 'apiKey',
};

const secrets = (current = currentHex, previous: string[] = []) =>
  new Secrets({
    current: new SecretsKey(current),
    previous: previous.map((hex) => new SecretsKey(hex)),
  });

describe('plugin secrets', () => {
  it('unlocks a locked value for its place', () => {
    const box = secrets();

    expect(box.unlock(box.lock('sk-live-123', place), place)).toBe('sk-live-123');
  });

  it('locks an empty value too, and unlocks it as empty', () => {
    const box = secrets();

    expect(box.unlock(box.lock('', place), place)).toBe('');
  });

  it('locks the same value differently each time', () => {
    const box = secrets();

    expect(box.lock('sk-live-123', place)).not.toBe(box.lock('sk-live-123', place));
  });

  it('stores v1, the key id, a 12-byte IV and the ciphertext with its 16-byte tag', () => {
    const stored = secrets().lock('sk-live-123', place);
    const [version, keyId, iv, sealed, ...rest] = stored.split('.');

    expect(rest).toEqual([]);
    expect(version).toBe('v1');
    // The first 8 hex characters of the key's SHA-256 (worked out apart from this code).
    expect(keyId).toBe('204ce61b');
    expect(Buffer.from(iv ?? '', 'base64url')).toHaveLength(12);
    expect(Buffer.from(sealed ?? '', 'base64url')).toHaveLength('sk-live-123'.length + 16);
    expect(stored).not.toContain('sk-live-123');
  });

  it('refuses a stored value with one changed byte as unreadable', () => {
    const box = secrets();
    const [version, keyId, iv, sealed] = box.lock('sk-live-123', place).split('.');
    const bytes = Buffer.from(sealed ?? '', 'base64url');
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    const changed = [version, keyId, iv, bytes.toString('base64url')].join('.');

    expect(box.unlock(changed, place)).toBe(unreadable);
  });

  it.each([
    ['organization', { ...place, organizationId: '7d0e3c1b-2a4f-4e5d-8c6b-9a0b1c2d3e4f' }],
    ['plugin', { ...place, plugin: 'ai-summary' }],
    ['setting', { ...place, key: 'apiSecret' }],
  ])('refuses a value copied to another %s as unreadable', (_, elsewhere) => {
    const box = secrets();

    expect(box.unlock(box.lock('sk-live-123', place), elsewhere)).toBe(unreadable);
  });

  it('keeps the parts of a place apart, so moving text between them does not open a value', () => {
    const box = secrets();
    const stored = box.lock('sk-live-123', { ...place, plugin: 'ocr', key: 'apiKey' });

    expect(box.unlock(stored, { ...place, plugin: 'ocra', key: 'piKey' })).toBe(unreadable);
  });

  it.each([
    ['empty', ''],
    ['not a stored value', 'sk-live-123'],
    ['an unknown version', 'v2.204ce61b.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA'],
    ['missing its tag', 'v1.204ce61b.AAAAAAAAAAAAAAAA.AAAA'],
  ])('gives unreadable for a stored value that is %s', (_, stored) => {
    expect(secrets().unlock(stored, place)).toBe(unreadable);
  });

  it('unlocks a value locked under a previous key, and says it is not under the current key', () => {
    const stored = secrets(previousHex).lock('sk-live-123', place);
    const rotated = secrets(currentHex, [otherHex, previousHex]);

    expect(rotated.unlock(stored, place)).toBe('sk-live-123');
    expect(rotated.isCurrent(stored)).toBe(false);
    expect(rotated.isCurrent(rotated.lock('sk-live-123', place))).toBe(true);
  });

  it('locks new values with the current key, never a previous one', () => {
    const rotated = secrets(currentHex, [previousHex]);

    expect(secrets(previousHex).unlock(rotated.lock('sk-live-123', place), place)).toBe(unreadable);
    expect(secrets(currentHex).unlock(rotated.lock('sk-live-123', place), place)).toBe(
      'sk-live-123',
    );
  });

  it('gives unreadable for a value locked under a key it has neither as current nor previous', () => {
    const stored = secrets(otherHex).lock('sk-live-123', place);

    expect(secrets(currentHex, [previousHex]).unlock(stored, place)).toBe(unreadable);
  });

  it('never shows the key when a key is printed or turned into JSON', () => {
    const key = new SecretsKey(currentHex);
    const shown = [String(key), JSON.stringify({ key }), inspect({ key })].join(' ');

    expect(shown).not.toContain(currentHex);
    expect(shown).toContain('[secrets key]');
  });
});

describe('plugin login passwords', () => {
  const password = (hex: string, plugin: string, kind: 'owner' | 'plain') =>
    pluginLoginPassword(new SecretsKey(hex), plugin, kind);

  it('works out the same password from the same key, plugin and login every time', () => {
    expect(password(currentHex, 'auto-tag', 'plain')).toMatch(/^[0-9a-f]{64}$/);
    expect(password(currentHex, 'auto-tag', 'plain')).toBe(
      password(currentHex, 'auto-tag', 'plain'),
    );
  });

  it('gives each login, plugin and key a password of its own', () => {
    const passwords = new Set([
      password(currentHex, 'auto-tag', 'plain'),
      password(currentHex, 'auto-tag', 'owner'),
      password(currentHex, 'ocr', 'plain'),
      password(otherHex, 'auto-tag', 'plain'),
    ]);

    expect(passwords.size).toBe(4);
  });
});
