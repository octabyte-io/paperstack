import { createHash } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { crc32 } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import yauzl from 'yauzl';
import { readZip, sha256Of, usesZip64 } from '../../testing/exports.js';
import { writeZip, type ZipEntry } from './zip-writer.js';

const modifiedAt = new Date('2026-03-12T10:20:30Z');

/** `count` tiny files, `0.txt` holding `0` and so on. */
function* tinyFiles(count: number): Generator<ZipEntry> {
  for (let n = 0; n < count; n++) yield { path: `${String(n)}.txt`, data: Buffer.from(String(n)) };
}

/** The whole ZIP `stream` writes, in memory. */
async function wholeZip(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks);
}

describe('the ZIP writer', () => {
  it('writes a plain ZIP up to 65,534 entries, and ZIP64 from 65,535 (which a plain ZIP cannot count)', async () => {
    const plain = await wholeZip(writeZip(tinyFiles(65_534), modifiedAt));
    expect(usesZip64(plain)).toBe(false);
    const big = await wholeZip(writeZip(tinyFiles(65_535), modifiedAt));
    expect(usesZip64(big)).toBe(true);
    const entries = await readZip(big);
    expect(entries).toHaveLength(65_535);
    expect(entries.at(-1)).toEqual({ path: '65534.txt', bytes: Buffer.from('65534') });
  });

  it('writes folders and files of a small archive as a plain ZIP', async () => {
    function* entries(): Generator<ZipEntry> {
      yield { path: 'Top/', directory: true };
      yield { path: 'Top/a.txt', data: Buffer.from('held') };
      yield {
        path: 'Top/b.txt',
        data: Readable.from([Buffer.from('stre'), Buffer.from('amed')]),
        size: 8,
      };
    }
    const zip = await wholeZip(writeZip(entries(), modifiedAt));
    expect(usesZip64(zip)).toBe(false);
    expect(await readZip(zip)).toEqual([
      { path: 'Top/', bytes: Buffer.alloc(0) },
      { path: 'Top/a.txt', bytes: Buffer.from('held') },
      { path: 'Top/b.txt', bytes: Buffer.from('streamed') },
    ]);
  });

  it('fails when a streamed file is not the size it was said to be', async () => {
    function* entries(): Generator<ZipEntry> {
      yield { path: 'a.txt', data: Readable.from([Buffer.from('longer')]), size: 3 };
    }
    await expect(text(writeZip(entries(), modifiedAt))).rejects.toThrow(/6 bytes, not 3/);
  });
});

/** 4.1 GB: 100 MiB past what a plain ZIP can hold. */
const hugeSize = 2 ** 32 + 100 * 2 ** 20;
/** The SHA-256 of `hugeSize` zero bytes (`head -c 4399824896 /dev/zero | sha256sum`). */
const hugeSha256 = '28d8f4e080ae3eab01aeacb29bf952050a280fe00e1312e8a85c4f2fc5be7fab';
const zeros = Buffer.alloc(2 ** 20);

/** `size` zero bytes, a MiB at a time, never held whole. */
function* zeroBytes(size: number): Generator<Buffer> {
  for (let left = size; left > 0; left -= zeros.length) {
    yield left >= zeros.length ? zeros : zeros.subarray(0, left);
  }
}

/**
 * Writes `stream` to the file at `path`, skipping over every all-zero chunk rather than writing it,
 * so the file holds 4.1 GB without taking 4.1 GB of disk (a sparse file: what is skipped reads
 * back as zeros).
 */
async function toSparseFile(stream: Readable, path: string): Promise<void> {
  const file = await open(path, 'w');
  let position = 0;
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      const allZero = chunk.length <= zeros.length && chunk.equals(zeros.subarray(0, chunk.length));
      if (!allZero) await file.write(chunk, 0, chunk.length, position);
      position += chunk.length;
    }
    await file.truncate(position);
  } finally {
    await file.close();
  }
}

/** What yauzl reads of each entry of the ZIP file at `path`: its bytes counted, never held. */
async function readZipFile(path: string) {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, strictFileNames: true }, (error, opened) => {
      if (error) reject(error);
      else resolve(opened);
    });
  });
  const read: {
    path: string;
    size: number;
    sha256: string;
    crcMatches: boolean;
    zip64: boolean;
  }[] = [];
  return new Promise<typeof read>((resolve, reject) => {
    zip.on('error', reject);
    zip.on('end', () => {
      resolve(read);
    });
    zip.on('entry', (entry: yauzl.Entry) => {
      zip.openReadStream(entry, (error, stream) => {
        if (error) {
          reject(error);
          return;
        }
        const hash = createHash('sha256');
        let crc = 0;
        let size = 0;
        stream.on('data', (chunk: Buffer) => {
          hash.update(chunk);
          crc = crc32(chunk, crc);
          size += chunk.length;
        });
        stream.on('error', reject);
        stream.on('end', () => {
          read.push({
            path: entry.fileName,
            size,
            sha256: hash.digest('hex'),
            crcMatches: crc === entry.crc32,
            zip64: entry.extraFields.some(({ id }) => id === 0x0001),
          });
          zip.readEntry();
        });
      });
    });
    zip.readEntry();
  });
}

describe('the ZIP writer with a 4.1 GB file', () => {
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'paperstack-zip64-'));
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it(
    'streams it as ZIP64, and the ZIP reads back with its size and checksum',
    async () => {
      function* entries(): Generator<ZipEntry> {
        yield { path: 'Top/', directory: true };
        yield { path: 'Top/huge.bin', data: Readable.from(zeroBytes(hugeSize)), size: hugeSize };
        // Starts past 4 GB, so only ZIP64 can say where.
        yield { path: 'Top/after.txt', data: Buffer.from('after') };
      }
      const path = join(folder, 'huge.zip');
      await toSparseFile(writeZip(entries(), modifiedAt), path);
      const read = await readZipFile(path);
      expect(read).toEqual([
        {
          path: 'Top/',
          size: 0,
          sha256: sha256Of(Buffer.alloc(0)),
          crcMatches: true,
          zip64: false,
        },
        { path: 'Top/huge.bin', size: hugeSize, sha256: hugeSha256, crcMatches: true, zip64: true },
        {
          path: 'Top/after.txt',
          size: 5,
          sha256: sha256Of(Buffer.from('after')),
          crcMatches: true,
          zip64: true,
        },
      ]);
    },
    10 * 60_000,
  );
});
