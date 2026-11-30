import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fingerprint } from './file-fingerprint';

const nodeSha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe("a file's fingerprint", () => {
  it('is the SHA-256 of an empty file', async () => {
    expect(await fingerprint(new Blob([]))).toBe(nodeSha256(new Uint8Array()));
  });

  it('is the known SHA-256 of "abc"', async () => {
    expect(await fingerprint(new Blob(['abc']))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('matches Node for a file read in several chunks', async () => {
    const bytes = randomBytes(10_000);

    expect(await fingerprint(new Blob([bytes]), 1024)).toBe(nodeSha256(bytes));
  });

  it("is nothing (the check can't run) when the file can't be read", async () => {
    const broken = {
      size: 10,
      slice: () => ({ arrayBuffer: () => Promise.reject(new Error('NotReadableError')) }),
    };

    expect(await fingerprint(broken)).toBeUndefined();
  });
});
