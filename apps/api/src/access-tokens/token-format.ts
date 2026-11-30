import { randomInt } from 'node:crypto';
import { crc32 } from 'node:zlib';

// What an access token looks like (see the glossary): `pst_`, 43 random base62 characters (about
// 256 bits) and a 6-character base62 CRC32 checksum of those 43. The checksum lets a mistyped or
// made-up token be turned away without looking anything up. A plugin token (ADR 0072) has the same
// shape with its own start, `psp_`, so its kind is known from the start alone.

/** The start of each kind of token. */
const prefixes = { access: 'pst_', plugin: 'psp_' } as const;

/** The kinds of token the api takes: an access token, or a plugin token. */
export type TokenKind = keyof typeof prefixes;

const prefixLength = 4;
const randomLength = 43;
const checksumLength = 6;
const base62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const shape = new RegExp(
  `^(?:${Object.values(prefixes).join('|')})[0-9A-Za-z]{${String(randomLength + checksumLength)}}$`,
  'u',
);

/** The CRC32 of `random` in 6 base62 digits, zeros first. */
function checksumOf(random: string): string {
  let left = crc32(random);
  let digits = '';
  for (let i = 0; i < checksumLength; i++) {
    digits = `${base62.charAt(left % 62)}${digits}`;
    left = Math.floor(left / 62);
  }
  return digits;
}

/** A new token of `kind`, from the platform's secure random. */
function made(kind: TokenKind): string {
  const random = Array.from({ length: randomLength }, () => base62.charAt(randomInt(62))).join('');
  return `${prefixes[kind]}${random}${checksumOf(random)}`;
}

/** A new access token, from the platform's secure random. */
export const makeToken = (): string => made('access');

/** A new plugin token, from the platform's secure random. */
export const makePluginToken = (): string => made('plugin');

/**
 * The kind of token `token` is by its start, when it also has a token's length, alphabet and
 * checksum; nothing otherwise. Reads no database.
 */
export function kindOfToken(token: string): TokenKind | undefined {
  if (!shape.test(token)) return undefined;
  const random = token.slice(prefixLength, prefixLength + randomLength);
  if (checksumOf(random) !== token.slice(prefixLength + randomLength)) return undefined;
  return token.startsWith(prefixes.access) ? 'access' : 'plugin';
}

/** Whether `token` has an access token's prefix, length, alphabet and checksum; reads no database. */
export const looksValid = (token: string): boolean => kindOfToken(token) === 'access';

/** The last 4 characters of `token`, which name it safely: shown as `pst_…a1b2`. */
export const hintOf = (token: string): string => token.slice(-4);
