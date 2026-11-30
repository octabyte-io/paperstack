import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';

// No look-alikes: no 0/O, no 1/I/L. 31 characters, so 8 of them hold about 40 bits.
const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const length = 8;

/** Upper case, without spaces or dashes, so small typing differences don't matter. */
const normalize = (code: string) => code.replace(/[\s-]/g, '').toUpperCase();
const digest = (code: string) => createHash('sha256').update(code).digest();

/**
 * The setup code: proof that whoever finishes setup can read the api log. Lives only in this
 * process's memory; never stored, never preset, never sent by any endpoint.
 */
@Injectable()
export class SetupCode {
  private code: string | undefined;

  /** The current code as shown in the log (`7KQ4-M2XD`), or nothing once discarded or never made. */
  get shown(): string | undefined {
    return this.code && `${this.code.slice(0, 4)}-${this.code.slice(4)}`;
  }

  /** Makes a fresh code from secure random and returns it as shown. */
  make(): string {
    this.code = Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join('');
    return this.shown ?? '';
  }

  /** True when a code exists and the attempt matches it, ignoring case, spaces and dashes. Constant time. */
  matches(attempt: string): boolean {
    if (!this.code) return false;
    // Comparing digests keeps the time the same whatever the attempt's length.
    return timingSafeEqual(digest(normalize(attempt)), digest(this.code));
  }

  discard(): void {
    this.code = undefined;
  }
}
