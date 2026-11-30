import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password-hash.js';

// Made by @node-rs/argon2 2.x with its defaults (Argon2id, m=19456, t=2, p=1, 32-byte hash) and the
// salt "paperstack-salt!", so it proves the helper matches that library byte for byte.
const referenceHash =
  '$argon2id$v=19$m=19456,t=2,p=1$cGFwZXJzdGFjay1zYWx0IQ$XSToCo5i7O6N5m+L3Ix6fsqFyNRnYa8IPKG9GPn/sNc';

describe('password hashing', () => {
  it('verifies a hash made by @node-rs/argon2, and only for the right password', async () => {
    expect(await verifyPassword(referenceHash, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(referenceHash, 'correct horse battery stapler')).toBe(false);
  });

  it('writes a PHC Argon2id string at the fixed settings, with a fresh salt each time', async () => {
    const first = await hashPassword('correct horse battery staple');
    const second = await hashPassword('correct horse battery staple');

    expect(first).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
    expect(second).not.toBe(first);
    expect(await verifyPassword(first, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(first, 'Correct horse battery staple')).toBe(false);
  });

  it('reads the settings from the stored string, so hashes made with other settings still verify', async () => {
    // Same library, memoryCost 8192 and timeCost 3.
    const weaker =
      '$argon2id$v=19$m=8192,t=3,p=1$cGFwZXJzdGFjay1zYWx0IQ$1yDAMsord4caJbOdt3GP/zQL536+DhfwBldFLxQaBHs';
    expect(await verifyPassword(weaker, 'correct horse battery staple')).toBe(true);
  });

  it('answers false for anything that is not an Argon2id PHC string', async () => {
    for (const stored of [
      '',
      'plain',
      '$argon2i$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA',
      '$bcrypt$x',
    ]) {
      expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(false);
    }
  });
});
