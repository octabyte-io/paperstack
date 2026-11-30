import { describe, expect, it } from 'vitest';
import { hintOf, kindOfToken, looksValid, makePluginToken, makeToken } from './token-format.js';

// A token made by hand: `pst_`, 43 random characters, then the CRC32 of those 43 (2782991888) in
// 6 base62 digits, worked out apart from the code (0-9, A-Z, a-z).
const known = 'pst_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG32L9Jw';

describe('the access token format', () => {
  it('makes pst_ + 43 base62 characters + a 6-character checksum', () => {
    const token = makeToken();

    expect(token).toMatch(/^pst_[0-9A-Za-z]{49}$/u);
    expect(looksValid(token)).toBe(true);
  });

  it('never makes the same token twice', () => {
    expect(new Set(Array.from({ length: 100 }, makeToken)).size).toBe(100);
  });

  it('takes a known token by its checksum', () => {
    expect(looksValid(known)).toBe(true);
  });

  it.each([
    ['a bad checksum', `${known.slice(0, -1)}x`],
    ['a changed random part', known.replace('0123', '1123')],
    ['a missing character', known.slice(0, -1)],
    ['an extra character', `${known}a`],
    ['a character outside base62', known.replace('abc', 'a-c')],
    ['another prefix', known.replace('pst_', 'pat_')],
    ['an upper-case prefix', known.replace('pst_', 'PST_')],
    ['no prefix', known.slice(4)],
    ['nothing', ''],
  ])('turns away %s', (_, token) => {
    expect(looksValid(token)).toBe(false);
  });

  it('hints a token by its last 4 characters', () => {
    expect(hintOf(known)).toBe('L9Jw');
  });
});

// The same 43 characters and checksum with a plugin token's start.
const knownPlugin = known.replace('pst_', 'psp_');

describe('the plugin token format', () => {
  it('makes psp_ + 43 base62 characters + a 6-character checksum', () => {
    const token = makePluginToken();

    expect(token).toMatch(/^psp_[0-9A-Za-z]{49}$/u);
    expect(kindOfToken(token)).toBe('plugin');
  });

  it('is never taken for an access token, nor an access token for one', () => {
    expect(looksValid(knownPlugin)).toBe(false);
    expect(kindOfToken(knownPlugin)).toBe('plugin');
    expect(kindOfToken(known)).toBe('access');
  });

  it.each([
    ['a bad checksum', `${knownPlugin.slice(0, -1)}x`],
    ['a missing character', knownPlugin.slice(0, -1)],
    ['an upper-case prefix', knownPlugin.replace('psp_', 'PSP_')],
    ['another prefix', knownPlugin.replace('psp_', 'psx_')],
    ['nothing', ''],
  ])('turns away %s', (_, token) => {
    expect(kindOfToken(token)).toBeUndefined();
  });
});
