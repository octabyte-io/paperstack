import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

// The one place that touches the secrets key (ADR 0060): it locks and unlocks plugin secrets with
// AES-256-GCM, each value tied to its place, and works out the passwords of plugins' database
// logins (ADR 0083). Nothing else reads the key's bytes.

const keys = new WeakMap<SecretsKey, Buffer>();

/**
 * One secrets key, made from its 64 hex characters (checked by the settings loader). Its bytes stay
 * inside this module: printing it or turning it into JSON shows `[secrets key]`, never the key.
 */
export class SecretsKey {
  /** A short fingerprint of the key: the first 8 hex characters of its SHA-256. */
  readonly id: string;

  constructor(hex: string) {
    const bytes = Buffer.from(hex, 'hex');
    if (bytes.length !== 32) throw new Error('A secrets key is exactly 64 hex characters');
    keys.set(this, bytes);
    this.id = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
  }

  toString(): string {
    return '[secrets key]';
  }

  toJSON(): string {
    return '[secrets key]';
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return '[secrets key]';
  }
}

/** The install's secrets keys: the current one, and older ones (`SECRETS_PREVIOUS_KEYS`) found by fingerprint. */
export interface SecretsKeys {
  current: SecretsKey;
  previous: readonly SecretsKey[];
}

/**
 * Where a secret belongs: its organization, its plugin's manifest name and the setting's key. A value
 * opens only in the place it was locked for.
 */
export interface SecretPlace {
  organizationId: string;
  plugin: string;
  key: string;
}

/** What unlocking gives for a value that can't be read: changed, moved, or under a key it doesn't have. */
export const unreadable = Symbol('unreadable');
export type Unreadable = typeof unreadable;

const version = 'v1';
const ivBytes = 12;
const tagBytes = 16;

/** The authenticated data for a place; JSON keeps its parts apart, so no two places share it. */
function boundTo(place: SecretPlace): Buffer {
  return Buffer.from(JSON.stringify([place.organizationId, place.plugin, place.key]));
}

/**
 * The dot-separated parts of a stored value, its version first (`v1`, the key's fingerprint, the
 * iv, the ciphertext and tag), or nothing when it isn't of this version.
 */
function partsOf(stored: string): string[] | undefined {
  const parts = stored.split('.');
  return parts[0] === version ? parts : undefined;
}

function bytesOf(key: SecretsKey): Buffer {
  const bytes = keys.get(key);
  if (bytes === undefined) throw new Error('Not a secrets key');
  return bytes;
}

/**
 * The one-way fingerprint of `key` a backup's manifest keeps (ADR 0135), so restore can tell a
 * backup made under another key: an HMAC-SHA-256 of a fixed text under the key, 64 hex characters.
 * It never gives the key back, and matches no other use of it.
 */
export function backupFingerprint(key: SecretsKey): string {
  return createHmac('sha256', bytesOf(key)).update('paperstack backup fingerprint').digest('hex');
}

/** The two database logins each plugin has (ADR 0068): the owner of its schema, and the plain one. */
export type PluginLoginKind = 'owner' | 'plain';

/**
 * The password of plugin `plugin`'s `kind` login, worked out from `key` and never stored (ADR 0083):
 * an HMAC-SHA256 of the key over the plugin's fixed name and the login's kind, as 64 hex characters.
 * The same key always gives the same password, so the api can set it again at any time.
 */
export function pluginLoginPassword(
  key: SecretsKey,
  plugin: string,
  kind: PluginLoginKind,
): string {
  return createHmac('sha256', bytesOf(key))
    .update(JSON.stringify(['plugin-login', plugin, kind]))
    .digest('hex');
}

/** Locks and unlocks plugin secrets under the install's secrets keys. */
export class Secrets {
  constructor(private readonly keys: SecretsKeys) {}

  /** Locks `value` for `place` under the current key, as `v1.<keyId>.<iv>.<ciphertext+tag>`. */
  lock(value: string, place: SecretPlace): string {
    const key = this.keys.current;
    const iv = randomBytes(ivBytes);
    const cipher = createCipheriv('aes-256-gcm', bytesOf(key), iv, { authTagLength: tagBytes });
    cipher.setAAD(boundTo(place));
    const sealed = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return [version, key.id, iv.toString('base64url'), sealed.toString('base64url')].join('.');
  }

  /**
   * The value `stored` holds for `place`, or {@link unreadable} when it was changed, belongs to another
   * place, or was locked under a key that is neither the current nor a previous one. Never empty for
   * a value that can't be read.
   */
  unlock(stored: string, place: SecretPlace): string | Unreadable {
    const parts = partsOf(stored);
    if (parts?.length !== 4) return unreadable;
    const [keyId, ivText = '', sealedText = ''] = parts.slice(1);
    const key = this.keyOf(keyId);
    const iv = Buffer.from(ivText, 'base64url');
    const sealed = Buffer.from(sealedText, 'base64url');
    if (key === undefined || iv.length !== ivBytes || sealed.length < tagBytes) return unreadable;
    try {
      const decipher = createDecipheriv('aes-256-gcm', bytesOf(key), iv, {
        authTagLength: tagBytes,
      });
      decipher.setAAD(boundTo(place));
      decipher.setAuthTag(sealed.subarray(sealed.length - tagBytes));
      const text = Buffer.concat([
        decipher.update(sealed.subarray(0, sealed.length - tagBytes)),
        decipher.final(),
      ]);
      return text.toString('utf8');
    } catch {
      return unreadable;
    }
  }

  /** Whether `stored` is locked under the current key (so it needs no re-encrypting). */
  isCurrent(stored: string): boolean {
    return partsOf(stored)?.[1] === this.keys.current.id;
  }

  /**
   * Whether `stored` names a key this install has, the current or a previous one; when not, no key
   * here can ever open it.
   */
  hasKeyFor(stored: string): boolean {
    return this.keyOf(partsOf(stored)?.[1]) !== undefined;
  }

  /** The key of this install, current or previous, whose fingerprint is `keyId`. */
  private keyOf(keyId: string | undefined): SecretsKey | undefined {
    return [this.keys.current, ...this.keys.previous].find((known) => known.id === keyId);
  }
}
