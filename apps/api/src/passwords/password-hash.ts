import { argon2, type Argon2Parameters, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

// Argon2id from built-in node:crypto (Node 24.7 or later), stored as a PHC string:
// $argon2id$v=19$m=<KiB>,t=<passes>,p=<lanes>$<salt>$<hash>, both in unpadded Base64. The output
// matches @node-rs/argon2 byte for byte, so either can read the other's hashes.

const deriveKey = promisify(argon2);

/** The OWASP minimum. Raised only by a release; hashes keep the settings they were made with. */
const settings = { memory: 19456, passes: 2, parallelism: 1 };
const saltBytes = 16;
const hashBytes = 32;

const phc = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

type Cost = Pick<Argon2Parameters, 'memory' | 'passes' | 'parallelism'>;

function derive(password: string, salt: Buffer, cost: Cost, tagLength: number): Promise<Buffer> {
  return deriveKey('argon2id', { message: password, nonce: salt, tagLength, ...cost });
}

const base64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

/**
 * Hashes a password with a fresh random salt, as a PHC Argon2id string. Always with the current
 * settings, except in tests that need a hash from older, weaker ones.
 */
export async function hashPassword(password: string, cost: Cost = settings): Promise<string> {
  const salt = randomBytes(saltBytes);
  const hash = await derive(password, salt, cost, hashBytes);
  const { memory, passes, parallelism } = cost;
  return `$argon2id$v=19$m=${String(memory)},t=${String(passes)},p=${String(parallelism)}$${base64(salt)}$${base64(hash)}`;
}

/** True when a stored PHC string was made with any setting (m, t, p) weaker than the current ones. */
export function needsRehash(stored: string): boolean {
  const [, memory, passes, parallelism] = phc.exec(stored) ?? [];
  return (
    Number(memory) < settings.memory ||
    Number(passes) < settings.passes ||
    Number(parallelism) < settings.parallelism
  );
}

/**
 * True when the password matches a stored PHC Argon2id string, using the settings stored in it.
 * Anything that is not such a string never matches.
 */
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  const [, memory, passes, parallelism, salt, hash] = phc.exec(stored) ?? [];
  if (!memory || !passes || !parallelism || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const cost = { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism) };
  const actual = await derive(password, Buffer.from(salt, 'base64'), cost, expected.length);
  return timingSafeEqual(actual, expected);
}
