import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';

// The export archive's one ZIP writer (ADR 0131): it streams the ZIP as its entries come, never
// holding a file in memory, never writing to disk and never needing to go back. Every file is
// stored as it is (exports are mostly PDFs and pictures, which don't shrink), and a streamed
// file's checksum and size follow it in a data descriptor. Names are UTF-8. It is a plain ZIP,
// which every unzipper opens, until a number passes what a plain ZIP can hold: then, and only
// there, ZIP64 says it (a file of 4 GB or more, a file starting past 4 GB, or 65,535 entries or
// more, a plain ZIP's all-ones values meaning "see ZIP64").

/**
 * One entry to write: a folder (its path ends in `/`), a file held in memory, or a file streamed,
 * with its size known up front (so its header can say whether it needs ZIP64).
 */
export type ZipEntry =
  | { path: string; directory: true }
  | { path: string; directory?: false; data: Buffer }
  | { path: string; directory?: false; data: Readable; size: number };

/** A streamed file's bytes didn't add up to the size it was given with. */
class SizeMismatchError extends Error {
  constructor(path: string, size: number, expected: number) {
    super(`The file ${path} streamed ${String(size)} bytes, not ${String(expected)}.`);
    this.name = 'SizeMismatchError';
  }
}

/** The all-ones values a plain ZIP field can't go past: they mean the real value is in ZIP64. */
const plainMostEntries = 0xffff;
const plainMostBytes = 0xffffffff;

/** Whether `bytes` (a size or an offset) needs ZIP64 to be written. */
const tooBig = (bytes: number) => bytes >= plainMostBytes;
/** `bytes` as a plain 4-byte field: itself, or all ones when ZIP64 holds it. */
const plainField = (bytes: number) => Math.min(bytes, plainMostBytes);

/** General purpose flags: names are UTF-8 (bit 11); sizes follow the data (bit 3). */
const utf8Names = 0x0800;
const sizesAfter = 0x0008;

/** The ZIP version an entry needs: 2.0, or 4.5 for ZIP64. Made by Unix (so its permissions are read). */
const plainVersion = 20;
const zip64Version = 45;
const madeBy = (version: number) => (3 << 8) | version;
const folderAttributes = ((0o40755 << 16) | 0x10) >>> 0;
const fileAttributes = (0o100644 << 16) >>> 0;

/** `when` as an MS-DOS time and date (UTC, two-second steps, from 1980). */
function dosTime(when: Date): { time: number; date: number } {
  const year = Math.max(when.getUTCFullYear(), 1980);
  return {
    time: (when.getUTCHours() << 11) | (when.getUTCMinutes() << 5) | (when.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((when.getUTCMonth() + 1) << 5) | when.getUTCDate(),
  };
}

type Stamp = ReturnType<typeof dosTime>;

/** The ZIP64 extra field holding `values`, 8 bytes each (none: no field). */
function zip64Extra(values: readonly number[]): Buffer {
  if (values.length === 0) return Buffer.alloc(0);
  const extra = Buffer.alloc(4 + 8 * values.length);
  extra.writeUInt16LE(0x0001, 0);
  extra.writeUInt16LE(8 * values.length, 2);
  values.forEach((value, index) => extra.writeBigUInt64LE(BigInt(value), 4 + 8 * index));
  return extra;
}

/** What the central directory keeps of one written entry. */
interface Written {
  name: Buffer;
  flags: number;
  crc: number;
  size: number;
  offset: number;
  directory: boolean;
}

/**
 * An entry's local header. `crc` and `size` are 0 when they follow the data; `zip64` (a file of
 * 4 GB or more) puts all ones in the size fields and its sizes in a ZIP64 extra field.
 */
function localHeader(
  name: Buffer,
  flags: number,
  stamp: Stamp,
  { crc, size, zip64 }: { crc: number; size: number; zip64: boolean },
) {
  const extra = zip64Extra(zip64 ? [size, size] : []);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(zip64 ? zip64Version : plainVersion, 4);
  header.writeUInt16LE(flags, 6);
  header.writeUInt16LE(0, 8);
  header.writeUInt16LE(stamp.time, 10);
  header.writeUInt16LE(stamp.date, 12);
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(zip64 ? plainMostBytes : size, 18);
  header.writeUInt32LE(zip64 ? plainMostBytes : size, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(extra.length, 28);
  return Buffer.concat([header, name, extra]);
}

/** The checksum and sizes after a streamed file: 8-byte sizes when its header is ZIP64. */
function dataDescriptor(crc: number, size: number, zip64: boolean) {
  const descriptor = Buffer.alloc(zip64 ? 24 : 16);
  descriptor.writeUInt32LE(0x08074b50, 0);
  descriptor.writeUInt32LE(crc, 4);
  if (zip64) {
    descriptor.writeBigUInt64LE(BigInt(size), 8);
    descriptor.writeBigUInt64LE(BigInt(size), 16);
  } else {
    descriptor.writeUInt32LE(size, 8);
    descriptor.writeUInt32LE(size, 12);
  }
  return descriptor;
}

/** An entry's central directory header, with ZIP64 for just the size or offset that needs it. */
function centralHeader(entry: Written, stamp: Stamp) {
  const extra = zip64Extra([
    ...(tooBig(entry.size) ? [entry.size, entry.size] : []),
    ...(tooBig(entry.offset) ? [entry.offset] : []),
  ]);
  const version = extra.length > 0 ? zip64Version : plainVersion;
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(madeBy(version), 4);
  header.writeUInt16LE(version, 6);
  header.writeUInt16LE(entry.flags, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(stamp.time, 12);
  header.writeUInt16LE(stamp.date, 14);
  header.writeUInt32LE(entry.crc, 16);
  header.writeUInt32LE(plainField(entry.size), 20);
  header.writeUInt32LE(plainField(entry.size), 24);
  header.writeUInt16LE(entry.name.length, 28);
  header.writeUInt16LE(extra.length, 30);
  // Comment, disk number and internal attributes: none.
  header.writeUInt32LE(entry.directory ? folderAttributes : fileAttributes, 38);
  header.writeUInt32LE(plainField(entry.offset), 42);
  return Buffer.concat([header, entry.name, extra]);
}

/**
 * The end of the ZIP, after a central directory of `count` entries and `size` bytes starting at
 * `offset`: the plain end record, preceded by the ZIP64 end record and its locator only when one
 * of the three passes what the plain record can hold (which then holds all ones).
 */
function endOfDirectory(count: number, size: number, offset: number) {
  const zip64 = count >= plainMostEntries || tooBig(size) || tooBig(offset);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(zip64 ? plainMostEntries : count, 8);
  end.writeUInt16LE(zip64 ? plainMostEntries : count, 10);
  end.writeUInt32LE(zip64 ? plainMostBytes : size, 12);
  end.writeUInt32LE(zip64 ? plainMostBytes : offset, 16);
  if (!zip64) return end;
  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50, 0);
  record.writeBigUInt64LE(BigInt(record.length - 12), 4);
  record.writeUInt16LE(madeBy(zip64Version), 12);
  record.writeUInt16LE(zip64Version, 14);
  // This disk and the directory's disk: 0.
  record.writeBigUInt64LE(BigInt(count), 24);
  record.writeBigUInt64LE(BigInt(count), 32);
  record.writeBigUInt64LE(BigInt(size), 40);
  record.writeBigUInt64LE(BigInt(offset), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(offset + size), 8);
  locator.writeUInt32LE(1, 16);
  return Buffer.concat([record, locator, end]);
}

/** The ZIP's bytes, chunk by chunk, as `entries` come. */
async function* zipChunks(
  entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>,
  modifiedAt: Date,
): AsyncGenerator<Buffer> {
  const stamp = dosTime(modifiedAt);
  const written: Written[] = [];
  let offset = 0;
  /** Counts `chunk` into the offset. */
  const counted = (chunk: Buffer) => {
    offset += chunk.length;
    return chunk;
  };
  for await (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8');
    const start = offset;
    const directory = entry.directory === true;
    if (entry.directory === true || !('size' in entry)) {
      const data = entry.directory === true ? Buffer.alloc(0) : entry.data;
      const crc = crc32(data);
      const size = data.length;
      yield counted(localHeader(name, utf8Names, stamp, { crc, size, zip64: tooBig(size) }));
      yield counted(data);
      written.push({ name, flags: utf8Names, crc, size, offset: start, directory });
      continue;
    }
    const flags = utf8Names | sizesAfter;
    const zip64 = tooBig(entry.size);
    yield counted(localHeader(name, flags, stamp, { crc: 0, size: 0, zip64 }));
    let crc = 0;
    let size = 0;
    for await (const chunk of entry.data as AsyncIterable<Buffer>) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      yield counted(chunk);
    }
    if (size !== entry.size) throw new SizeMismatchError(entry.path, size, entry.size);
    yield counted(dataDescriptor(crc, size, zip64));
    written.push({ name, flags, crc, size, offset: start, directory: false });
  }
  const directoryStart = offset;
  for (const entry of written) yield counted(centralHeader(entry, stamp));
  yield endOfDirectory(written.length, offset - directoryStart, directoryStart);
}

/**
 * Streams a ZIP of `entries`, in their order, every entry dated `modifiedAt`: a plain ZIP, using
 * ZIP64 only where a size, an offset or the count of entries needs it. A file's stream failing,
 * or not giving the size it came with, fails the ZIP's stream.
 */
export function writeZip(
  entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>,
  modifiedAt: Date,
): Readable {
  return Readable.from(zipChunks(entries, modifiedAt), { objectMode: false });
}
