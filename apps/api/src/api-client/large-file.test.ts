import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileFromPath, saveToFile } from '@octabyte-io/paperstack-api-client/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startClientHarness } from '../testing/api-client.js';
import { sample } from '../testing/samples.js';

const oneMegabyte = 1024 * 1024;

/** The SHA-256 of the file at `path`, read bit by bit. */
async function hashOf(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** Writes a PDF of `megabytes` MB to `path`: a real PDF padded with comment bytes, a megabyte at a time. */
async function writeLargePdf(path: string, megabytes: number): Promise<void> {
  const pdf = await sample('pdf');
  const padding = Buffer.alloc(oneMegabyte, '%');
  // Each megabyte's last bytes differ, so a dropped or repeated piece changes the hash.
  const pieces = function* () {
    yield pdf;
    for (let count = 0; count < megabytes; count += 1) {
      padding.writeUInt32BE(count, oneMegabyte - 4);
      yield Buffer.from(padding);
    }
  };
  await pipeline(Readable.from(pieces()), createWriteStream(path));
}

describe('a large file through the api client', () => {
  let harness: Awaited<ReturnType<typeof startClientHarness>>;

  beforeAll(async () => {
    harness = await startClientHarness();
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('streams up from disk and back down to disk byte for byte', async () => {
    const ps = await harness.clientWith();
    const original = join(harness.folder, 'Scans 2026.pdf');
    const copy = join(harness.folder, 'Scans 2026 (downloaded).pdf');
    await writeLargePdf(original, 64);
    const { size } = await stat(original);

    const uploaded = await ps.documents.upload({ body: { file: await fileFromPath(original) } });
    const download = await ps.documents.download({ path: { id: uploaded.id } });
    await saveToFile(download, copy);

    expect(uploaded).toMatchObject({ fileName: 'Scans 2026.pdf', sizeBytes: size });
    expect(download).toMatchObject({ fileName: 'Scans 2026.pdf', size });
    expect((await stat(copy)).size).toBe(size);
    expect(await hashOf(copy)).toBe(await hashOf(original));
  }, 120_000);
});
