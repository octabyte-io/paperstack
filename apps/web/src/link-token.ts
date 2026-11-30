/** A token is base64url: letters, digits, `-` and `_`. */
const tokenShape = /^[\w-]+$/;

/**
 * An emailed link's token (invite, verify or reset) from the address's `#` part
 * (`location.hash`), or `undefined` when there is none worth asking the api about. Spaces copied around it are dropped.
 */
export function linkToken(hash: string): string | undefined {
  let token: string;
  try {
    token = decodeURIComponent(hash.replace(/^#/, '')).trim();
  } catch {
    return undefined;
  }
  return tokenShape.test(token) ? token : undefined;
}
