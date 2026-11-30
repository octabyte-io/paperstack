// A plain tar reader, the other half of `tar.ts`: it reads a tar as it streams in (a file, or a
// pipe read only once), one entry after the other, taking ustar headers and the pax headers that
// carry a long path or a big size.

const block = 512;

/** One entry read from a tar: a file whose bytes come next, a folder, or anything else. */
export type ReadTarEntry =
  | {
      kind: 'file';
      /** Its path inside the tar, `/`-separated. */
      path: string;
      size: number;
      /**
       * Its bytes, read from the tar as they are asked for; what isn't read is skipped before the
       * next entry. Throws `TarEndedEarlyError` when the tar ends inside them.
       */
      body: AsyncIterable<Buffer>;
    }
  | { kind: 'folder' | 'other'; path: string };

/** Thrown when a tar ends before its end mark, inside a header or an entry's bytes. */
export class TarEndedEarlyError extends Error {
  constructor() {
    super('The tar ends early.');
    this.name = 'TarEndedEarlyError';
  }
}

/** Thrown when a header's checksum doesn't match: nothing after it can be found. */
export class TarHeaderError extends Error {
  constructor() {
    super("A tar header's checksum doesn't match.");
    this.name = 'TarHeaderError';
  }
}

/** Bytes taken from a stream in the sizes asked for. */
class ByteSource {
  private readonly held: Buffer[] = [];
  private heldBytes = 0;
  private ended = false;

  constructor(private readonly source: AsyncIterator<Buffer>) {}

  /** Reads until `size` bytes are held or the stream ends; answers whether they are. */
  private async fill(size: number): Promise<boolean> {
    while (this.heldBytes < size && !this.ended) {
      const next = await this.source.next();
      if (next.done === true) this.ended = true;
      else {
        this.held.push(next.value);
        this.heldBytes += next.value.length;
      }
    }
    return this.heldBytes >= size;
  }

  /** Up to `size` bytes from the front (at least one), or none once the stream has ended. */
  private async front(size: number): Promise<Buffer | undefined> {
    if (!(await this.fill(1))) return undefined;
    const first = this.held[0] ?? Buffer.alloc(0);
    const taken = first.subarray(0, size);
    if (taken.length === first.length) this.held.shift();
    else this.held[0] = first.subarray(size);
    this.heldBytes -= taken.length;
    return taken;
  }

  /** Exactly `size` bytes, or fewer when the stream ends first. */
  async take(size: number): Promise<Buffer> {
    await this.fill(size);
    const parts: Buffer[] = [];
    let left = size;
    while (left > 0) {
      const part = await this.front(left);
      if (part === undefined) break;
      parts.push(part);
      left -= part.length;
    }
    return Buffer.concat(parts);
  }

  /** Passes over `size` bytes; answers whether there were that many. */
  async skip(size: number): Promise<boolean> {
    let left = size;
    while (left > 0) {
      const part = await this.front(Math.min(left, 1 << 20));
      if (part === undefined) return false;
      left -= part.length;
    }
    return true;
  }

  /** `size` bytes as they come, in chunks; throws `TarEndedEarlyError` when the stream ends first. */
  async *stream(size: number, counted: (bytes: number) => void): AsyncGenerator<Buffer> {
    let left = size;
    while (left > 0) {
      const part = await this.front(Math.min(left, 1 << 20));
      if (part === undefined) throw new TarEndedEarlyError();
      left -= part.length;
      counted(part.length);
      yield part;
    }
  }
}

/** The text in `bytes` up to its first NUL. */
const text = (bytes: Buffer) => {
  const end = bytes.indexOf(0);
  return bytes.subarray(0, end === -1 ? bytes.length : end).toString('utf8');
};

/** An octal header field, or a big-endian binary one (the high bit set). */
function numberIn(bytes: Buffer): number {
  if (((bytes[0] ?? 0) & 0x80) !== 0) {
    let value = (bytes[0] ?? 0) & 0x7f;
    for (const byte of bytes.subarray(1)) value = value * 256 + byte;
    return value;
  }
  const digits = text(bytes).trim();
  return digits === '' ? 0 : parseInt(digits, 8);
}

/** Whether the header's own checksum matches its bytes (the checksum field read as spaces). */
function headerSumMatches(header: Buffer): boolean {
  let sum = 0;
  for (let at = 0; at < block; at += 1) sum += at >= 148 && at < 156 ? 32 : (header[at] ?? 0);
  return sum === numberIn(header.subarray(148, 156));
}

/** The records of a pax header, by key. */
function paxRecords(bytes: Buffer): Map<string, string> {
  const records = new Map<string, string>();
  let at = 0;
  while (at < bytes.length) {
    const space = bytes.indexOf(0x20, at);
    if (space === -1) break;
    const length = Number(bytes.subarray(at, space).toString('utf8'));
    if (!Number.isInteger(length) || length <= 0) break;
    const record = bytes.subarray(space + 1, at + length - 1).toString('utf8');
    const equals = record.indexOf('=');
    if (equals !== -1) records.set(record.slice(0, equals), record.slice(equals + 1));
    at += length;
  }
  return records;
}

const padded = (size: number) => Math.ceil(size / block) * block;

/**
 * The entries of the tar whose bytes `bytes` gives, in order, up to its end mark. Each file's body
 * must be read (or left) before the next entry is asked for. Throws `TarEndedEarlyError` when the
 * tar ends before its end mark, and `TarHeaderError` at a damaged header.
 */
export async function* readTar(bytes: AsyncIterable<Buffer>): AsyncGenerator<ReadTarEntry> {
  const source = new ByteSource(bytes[Symbol.asyncIterator]());
  let pax = new Map<string, string>();
  for (;;) {
    const header = await source.take(block);
    if (header.length < block) throw new TarEndedEarlyError();
    if (header.every((byte) => byte === 0)) {
      if ((await source.take(block)).length < block) throw new TarEndedEarlyError();
      return;
    }
    if (!headerSumMatches(header)) throw new TarHeaderError();
    const type = String.fromCharCode(header[156] ?? 0);
    const name = text(header.subarray(0, 100));
    const prefix = text(header.subarray(345, 500));
    const size = Number(pax.get('size') ?? numberIn(header.subarray(124, 136)));
    const path = (pax.get('path') ?? (prefix === '' ? name : `${prefix}/${name}`)).replace(
      /\/$/,
      '',
    );
    if (type === 'x' || type === 'g') {
      const records = await source.take(padded(size));
      if (records.length < padded(size)) throw new TarEndedEarlyError();
      if (type === 'x') pax = paxRecords(records.subarray(0, size));
      continue;
    }
    pax = new Map();
    if (type === '0' || type === '\0' || type === '7') {
      let read = 0;
      yield {
        kind: 'file',
        path,
        size,
        body: source.stream(size, (bytes) => {
          read += bytes;
        }),
      };
      if (!(await source.skip(padded(size) - read))) throw new TarEndedEarlyError();
      continue;
    }
    if (!(await source.skip(padded(size)))) throw new TarEndedEarlyError();
    yield { kind: type === '5' ? 'folder' : 'other', path };
  }
}
