import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

// A file's fingerprint (its SHA-256), worked out in the browser before sending so the upload can
// warn about a Duplicate first (ADR 0022). Plain code, wrapped by a Web Worker so big files don't
// freeze the page; the api's own SHA-256 stays the one that counts (ADR 0008).

/** What is read of a file: its size and its bytes, one slice at a time (a browser `File`). */
interface Readable {
  size: number;
  slice: (start: number, end: number) => { arrayBuffer: () => Promise<ArrayBuffer> };
}

/** How much of the file is read at a time: memory stays at one chunk, whatever the file's size. */
const chunkBytes = 4 * 1024 * 1024;

/**
 * The SHA-256 of `file` in small hex letters, read `chunkSize` bytes at a time with `slice()`
 * (never `crypto.subtle`, which plain-http installs lack and which needs the whole file in
 * memory), or nothing when the file can't be read: then the check can't run.
 */
export async function fingerprint(
  file: Readable,
  chunkSize = chunkBytes,
): Promise<string | undefined> {
  try {
    const hash = sha256.create();
    for (let at = 0; at < file.size; at += chunkSize) {
      const chunk = await file.slice(at, at + chunkSize).arrayBuffer();
      hash.update(new Uint8Array(chunk));
    }
    return bytesToHex(hash.digest());
  } catch {
    return undefined;
  }
}
