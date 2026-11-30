import { createHash } from 'node:crypto';
import type { UploadResult } from './storage-provider.js';

/** Measures size and SHA-256 of a file as its chunks stream past. */
export class FileFacts {
  private readonly hash = createHash('sha256');
  private sizeBytes = 0;

  /** Counts one chunk and returns it as bytes. */
  add(chunk: unknown): Buffer {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array | string);
    this.hash.update(bytes);
    this.sizeBytes += bytes.length;
    return bytes;
  }

  result(): UploadResult {
    return { sizeBytes: this.sizeBytes, sha256: this.hash.digest('hex') };
  }
}
